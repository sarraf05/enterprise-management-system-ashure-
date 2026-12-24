using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.EntityFrameworkCore;
using Microsoft.IdentityModel.Tokens;
using Ashure.Backend.Data;
using Ashure.Backend.Services;

var builder = WebApplication.CreateBuilder(args);

// 1. Controller ve Güvenlik Servisleri
var authSecurity = new AuthSecurityService(builder.Configuration);
builder.Services.AddSingleton(authSecurity);
builder.Services.AddControllers();
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen();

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

// 2. Sıkı CORS Yapılandırması (AllowCredentials ile wildcard kullanılmaz)
var allowedOrigins = (builder.Configuration["ALLOWED_ORIGINS"] ?? string.Empty)
    .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
    .Concat(new[]
    {
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://localhost:4173"
    })
    .Distinct()
    .ToArray();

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

// 3. Bulut Veritabanı Hazır Bağlantı Dizesi Yapılandırması
// Öncelik: DATABASE_URL -> ConnectionStrings:DefaultConnection -> Yerel SQLite varsayılanı
var rawConnectionString =
    Environment.GetEnvironmentVariable("DATABASE_URL")
    ?? builder.Configuration.GetConnectionString("DefaultConnection");

if (string.IsNullOrWhiteSpace(rawConnectionString))
{
    var rootDirectory = Directory.GetParent(builder.Environment.ContentRootPath)?.FullName
                        ?? builder.Environment.ContentRootPath;
    var databaseFolder = Path.Combine(rootDirectory, "database");
    if (!Directory.Exists(databaseFolder))
    {
        Directory.CreateDirectory(databaseFolder);
    }
    rawConnectionString = $"Data Source={Path.Combine(databaseFolder, "azure_clone.db")}";
}

// Faz 5 (Canlı Yayın) için DatabaseProvider ("Postgres" / "SqlServer" / "Sqlite") üzerinden tek satırla geçişe hazır yapı
var dbProvider = (builder.Configuration["DatabaseProvider"] ?? "Sqlite").Trim();
builder.Services.AddDbContext<AppDbContext>(options =>
{
    // Varsayılan yerel sağlayıcı: SQLite
    // Canlı yayında PostgreSQL (UseNpgsql) veya Azure SQL (UseSqlServer) sağlayıcısı bağlanabilir.
    _ = dbProvider;
    options.UseSqlite(rawConnectionString);
});

var app = builder.Build();

// 4. Veritabanını Başlat
using (var scope = app.Services.CreateScope())
{
    var context = scope.ServiceProvider.GetRequiredService<AppDbContext>();
    DbInitializer.Initialize(context);
}

// 5. HTTP Pipeline
if (app.Environment.IsDevelopment())
{
    app.UseSwagger();
    app.UseSwaggerUI(c =>
    {
        c.SwaggerEndpoint("/swagger/v1/swagger.json", "ASHURE API v1");
        c.RoutePrefix = "swagger";
    });
}

app.UseCors("AllowFrontend");
app.UseAuthentication();
app.UseAuthorization();
app.MapControllers();

app.Run();
