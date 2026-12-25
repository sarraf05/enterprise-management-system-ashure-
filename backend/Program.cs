using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Microsoft.IdentityModel.Tokens;
using Ashure.Backend.Data;
using Ashure.Backend.Services;

var builder = WebApplication.CreateBuilder(args);

builder.WebHost.ConfigureKestrel(options =>
{
    options.AddServerHeader = false;
});

var isDevelopment = builder.Environment.IsDevelopment();

// 1. Fail-Fast Üretim Yapılandırma Kontrolleri
var dbProvider = (Environment.GetEnvironmentVariable("DATABASE_PROVIDER")
                  ?? builder.Configuration["DatabaseProvider"]
                  ?? "Sqlite").Trim();

var rawConnectionString =
    Environment.GetEnvironmentVariable("DATABASE_URL")
    ?? builder.Configuration.GetConnectionString("DefaultConnection");

if (string.IsNullOrWhiteSpace(rawConnectionString))
{
    if (!isDevelopment)
    {
        throw new InvalidOperationException(
            "DATABASE_URL veya ConnectionStrings__DefaultConnection üretim ortamında zorunludur.");
    }

    var rootDirectory = Directory.GetParent(builder.Environment.ContentRootPath)?.FullName
                        ?? builder.Environment.ContentRootPath;
    var databaseFolder = Path.Combine(rootDirectory, "database");
    if (!Directory.Exists(databaseFolder))
    {
        Directory.CreateDirectory(databaseFolder);
    }
    rawConnectionString = $"Data Source={Path.Combine(databaseFolder, "azure_clone.db")}";
}

var envOrigins = (Environment.GetEnvironmentVariable("ALLOWED_ORIGINS")
                  ?? builder.Configuration["ALLOWED_ORIGINS"]
                  ?? string.Empty)
    .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
    .Distinct(StringComparer.OrdinalIgnoreCase)
    .ToArray();

if (!isDevelopment)
{
    if (envOrigins.Length == 0 || envOrigins.Any(o => o == "*"))
    {
        throw new InvalidOperationException(
            "ALLOWED_ORIGINS üretim ortamında zorunludur ve wildcard (*) içeremez.");
    }
}

var allowedOrigins = isDevelopment
    ? envOrigins.Concat(new[]
        {
            "http://localhost:5173",
            "http://127.0.0.1:5173",
            "http://localhost:3000",
            "http://127.0.0.1:3000",
            "http://localhost:4173"
        })
        .Distinct(StringComparer.OrdinalIgnoreCase)
        .ToArray()
    : envOrigins;

// 2. Controller, ProblemDetails, RateLimiter, HealthChecks ve Güvenlik Servisleri
var authSecurity = new AuthSecurityService(builder.Configuration, builder.Environment);
builder.Services.AddSingleton(authSecurity);
builder.Services.AddSingleton<IMessageEncryptionService, MessageEncryptionService>();
builder.Services.AddProblemDetails();
builder.Services.AddControllers();
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen();
builder.Services.AddHealthChecks();

builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    options.GlobalLimiter = PartitionedRateLimiter.Create<HttpContext, string>(httpContext =>
    {
        var ip = httpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown";
        return RateLimitPartition.GetFixedWindowLimiter(
            partitionKey: ip,
            factory: _ => new FixedWindowRateLimiterOptions
            {
                AutoReplenishment = true,
                PermitLimit = 300,
                Window = TimeSpan.FromMinutes(1),
                QueueLimit = 0
            });
    });
    options.AddFixedWindowLimiter("messages", limiter =>
    {
        limiter.AutoReplenishment = true;
        limiter.PermitLimit = 20;
        limiter.Window = TimeSpan.FromMinutes(1);
        limiter.QueueLimit = 0;
    });
});

builder.Services
    .AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer(options =>
    {
        options.TokenValidationParameters = new TokenValidationParameters
        {
            ValidateIssuer = false,
            ValidateAudience = false,
            ValidateIssuerSigningKey = true,
            IssuerSigningKey = authSecurity.GetSigningKey(),
            ValidateLifetime = true,
            ClockSkew = TimeSpan.FromSeconds(30)
        };
    });

builder.Services.AddAuthorization();

// 3. Sıkı CORS Yapılandırması (AllowCredentials ile wildcard kullanılmaz)
builder.Services.AddCors(options =>
{
    options.AddPolicy("AllowFrontend", policy =>
    {
        policy.WithOrigins(allowedOrigins)
            .AllowAnyHeader()
            .AllowAnyMethod()
            .AllowCredentials();
    });
});

// 4. Çift Veritabanı Sağlayıcı Soyutlaması (SQLite varsayılan + PostgreSQL hazır)
builder.Services.AddDbContext<AppDbContext>(options =>
{
    if (string.Equals(dbProvider, "PostgreSQL", StringComparison.OrdinalIgnoreCase)
        || string.Equals(dbProvider, "Postgres", StringComparison.OrdinalIgnoreCase))
    {
        throw new InvalidOperationException(
            "PostgreSQL sağlayıcısı için Npgsql.EntityFrameworkCore.PostgreSQL paketini ekleyip options.UseNpgsql(rawConnectionString) satırını etkinleştirin. Ayrıntılar: docs/deployment.md");
    }

    options.UseSqlite(rawConnectionString);
});

var app = builder.Build();

// 5. Veritabanını Başlat
using (var scope = app.Services.CreateScope())
{
    var context = scope.ServiceProvider.GetRequiredService<AppDbContext>();
    DbInitializer.Initialize(context);
}

// 6. Zorunlu Middleware Sırası:
// ExceptionHandler -> HSTS/HttpsRedirection -> Routing -> CORS -> SecurityHeaders -> Auth -> RateLimiter -> Authorization -> Endpoints
app.UseExceptionHandler(errorApp =>
{
    errorApp.Run(async context =>
    {
        var traceId = context.TraceIdentifier;
        var logger = context.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("GlobalExceptionHandler");
        logger.LogError("İşlenmeyen sunucu hatası oluştu. TraceId: {TraceId}", traceId);

        context.Response.StatusCode = StatusCodes.Status500InternalServerError;
        context.Response.ContentType = "application/problem+json; charset=utf-8";
        context.Response.Headers["X-Trace-Id"] = traceId;
        await context.Response.WriteAsJsonAsync(new
        {
            type = "https://httpstatuses.com/500",
            title = "Sunucu Hatası",
            status = 500,
            detail = "Sunucu tarafında beklenmeyen bir hata oluştu. Lütfen daha sonra tekrar deneyiniz.",
            message = "Sunucu tarafında beklenmeyen bir hata oluştu. Lütfen daha sonra tekrar deneyiniz.",
            traceId
        });
    });
});

if (!app.Environment.IsDevelopment())
{
    app.UseHsts();
    app.UseHttpsRedirection();
}

app.UseRouting();
app.UseCors("AllowFrontend");

// Güvenlik Başlıkları + TraceId (CSP frame-ancestors yalnızca /api/* için; önizleme iframe'i korunur)
app.Use(async (context, next) =>
{
    var headers = context.Response.Headers;
    headers.Remove("X-Powered-By");
    headers["X-Trace-Id"] = context.TraceIdentifier;
    headers["X-Content-Type-Options"] = "nosniff";
    headers["Referrer-Policy"] = "strict-origin-when-cross-origin";
    headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()";

    if (context.Request.Path.StartsWithSegments("/api"))
    {
        headers["Cache-Control"] = "no-store, no-cache, must-revalidate";
        headers["Pragma"] = "no-cache";
        headers["X-Frame-Options"] = "DENY";
        headers["Content-Security-Policy"] = "default-src 'none'; frame-ancestors 'none'";
    }

    await next();
});

if (app.Environment.IsDevelopment())
{
    app.UseSwagger();
    app.UseSwaggerUI(c =>
    {
        c.SwaggerEndpoint("/swagger/v1/swagger.json", "ASHURE API v1");
        c.RoutePrefix = "swagger";
    });
}

app.UseAuthentication();
app.UseRateLimiter();
app.UseAuthorization();

// Sağlık Kontrolü Uç Noktaları (Hassas bilgi sızdırmaz)
app.MapGet("/health/live", () => Results.Ok(new { status = "live", timestamp = DateTime.UtcNow }));
app.MapGet("/health/ready", async (AppDbContext db, CancellationToken ct) =>
{
    try
    {
        var canConnect = await db.Database.CanConnectAsync(ct);
        if (!canConnect)
        {
            return Results.Json(new { status = "unready", database = "disconnected" }, statusCode: StatusCodes.Status503ServiceUnavailable);
        }
        return Results.Ok(new { status = "ready", database = "connected", timestamp = DateTime.UtcNow });
    }
    catch
    {
        return Results.Json(new { status = "unready", database = "error" }, statusCode: StatusCodes.Status503ServiceUnavailable);
    }
});

app.MapControllers();

app.Run();
