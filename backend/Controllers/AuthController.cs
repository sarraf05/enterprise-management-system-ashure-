using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Ashure.Backend.Data;
using Ashure.Backend.DTOs;
using Ashure.Backend.Models;
using Ashure.Backend.Services;

namespace Ashure.Backend.Controllers;

[ApiController]
[Route("api/[controller]")]
public class AuthController : ControllerBase
{
    private const string RefreshCookieName = "ashure_refresh";
    private const int MaxFailedAttempts = 5;
    private const int LockoutMinutes = 15;

    private readonly AppDbContext _context;
    private readonly AuthSecurityService _authService;

    public AuthController(AppDbContext context, AuthSecurityService authService)
    {
        _context = context;
        _authService = authService;
    }

    /// <summary>
    /// POST /api/auth/register-company
    /// Yeni şirket (Organization) ve o şirkete özel Patron (Admin) hesabı oluşturur.
    /// Çalışanlar bu uç noktadan kendi kendine kayıt olamaz; sadece şirket içi Patron/Leader ekler.
    /// </summary>
    [HttpPost("register-company")]
    [AllowAnonymous]
    public async Task<ActionResult> RegisterCompany([FromBody] RegisterCompanyDto dto)
    {
        if (!ModelState.IsValid) return BadRequest(ModelState);

        var companyName = dto.CompanyName.Trim();
        var username = dto.Username.Trim().ToLowerInvariant();
        var email = dto.Email.Trim().ToLowerInvariant();

        var exists = await _context.Users.AnyAsync(u => u.Username.ToLower() == username || u.Email.ToLower() == email);
        if (exists)
        {
            return Conflict(new { message = "Bu kullanıcı adı veya e-posta adresi zaten kayıtlı." });
        }

        var baseSlug = AuthSecurityService.GenerateSlug(companyName);
        var slug = baseSlug;
        var counter = 1;
        while (await _context.Organizations.AnyAsync(o => o.Slug == slug))
        {
            counter++;
            slug = $"{baseSlug}-{counter}";
        }

        var organization = new Organization
        {
            Name = companyName,
            Slug = slug,
            CreatedAt = DateTime.UtcNow
        };
        _context.Organizations.Add(organization);
        await _context.SaveChangesAsync();

        var user = new User
        {
            OrganizationId = organization.Id,
            TeamId = null,
            Username = username,
            Email = email,
            FullName = dto.FullName.Trim(),
            Role = "Patron",
            IsActive = true,
            MustChangePassword = false,
            CreatedAt = DateTime.UtcNow
        };
        user.PasswordHash = _authService.HashPassword(user, dto.Password);

        _context.Users.Add(user);
        await _context.SaveChangesAsync();

        _context.UserPermissions.Add(new UserPermission
        {
            UserId = user.Id,
            CanCreateEpic = true,
            CanCreateFeature = true,
            CanCreateUserStory = true,
            CanCreateSprint = true,
            CanManageDependencies = true
        });
        await _context.SaveChangesAsync();

        user.Organization = organization;
        var accessToken = _authService.GenerateAccessToken(user);
        await IssueRefreshCookieAsync(user.Id);
        await AuthSecurityService.WriteAuditAsync(
            _context,
            organization.Id,
            user.Id,
            null,
            "COMPANY_REGISTERED",
            "Organization",
            organization.Id.ToString(),
            $"{organization.Name} ({organization.Slug}) oluşturuldu; Patron: {user.Username}.",
            GetIp()
        );

        return StatusCode(201, new
        {
            accessToken,
            user = AuthSecurityService.MapUserResponse(user),
            organization = new { organization.Id, organization.Name, organization.Slug }
        });
    }

    [HttpPost("login")]
    [AllowAnonymous]
    public async Task<ActionResult> Login([FromBody] LoginRequestDto dto)
    {
        var identifier = (dto.Username ?? dto.Email ?? string.Empty).Trim().ToLowerInvariant();
        if (string.IsNullOrEmpty(identifier) || string.IsNullOrEmpty(dto.Password))
        {
            return BadRequest(new { message = "Kullanıcı adı/e-posta ve şifre zorunludur." });
        }

        var user = await _context.Users
            .Include(u => u.Organization)
            .Include(u => u.Team)
            .Include(u => u.Permission)
            .FirstOrDefaultAsync(u => u.Username.ToLower() == identifier || u.Email.ToLower() == identifier);

        if (user == null)
        {
            await AuthSecurityService.WriteAuditAsync(_context, null, null, null, "LOGIN_FAILED", "Auth", null, $"Tanımsız kullanıcı denemesi: {identifier}", GetIp());
            return Unauthorized(new { message = "Kullanıcı adı veya şifre hatalı." });
        }

        if (!user.IsActive)
        {
            return StatusCode(403, new { message = "Bu hesap devre dışı bırakılmıştır." });
        }

        if (user.LockoutEnd.HasValue && user.LockoutEnd.Value > DateTime.UtcNow)
        {
            return StatusCode(423, new { message = "Hesap çok fazla hatalı deneme nedeniyle geçici olarak kilitlendi." });
        }

        if (!_authService.VerifyPassword(user, dto.Password))
        {
            user.FailedLoginAttempts++;
            if (user.FailedLoginAttempts >= MaxFailedAttempts)
            {
                user.LockoutEnd = DateTime.UtcNow.AddMinutes(LockoutMinutes);
                await _context.SaveChangesAsync();
                await AuthSecurityService.WriteAuditAsync(_context, user.OrganizationId, user.Id, user.TeamId, "ACCOUNT_LOCKED", "User", user.Id.ToString(), "Hesap kilitlendi.", GetIp());
                return StatusCode(423, new { message = $"Çok fazla hatalı deneme. Hesap {LockoutMinutes} dakika kilitlendi." });
            }
            await _context.SaveChangesAsync();
            await AuthSecurityService.WriteAuditAsync(_context, user.OrganizationId, user.Id, user.TeamId, "LOGIN_FAILED", "User", user.Id.ToString(), "Hatalı şifre denemesi.", GetIp());
            return Unauthorized(new { message = "Kullanıcı adı veya şifre hatalı." });
        }

        user.FailedLoginAttempts = 0;
        user.LockoutEnd = null;
        await _context.SaveChangesAsync();

        var accessToken = _authService.GenerateAccessToken(user);
        await IssueRefreshCookieAsync(user.Id);
        await AuthSecurityService.WriteAuditAsync(_context, user.OrganizationId, user.Id, user.TeamId, "LOGIN_SUCCESS", "User", user.Id.ToString(), $"{user.Username} oturum açtı.", GetIp());

        return Ok(new { accessToken, user = AuthSecurityService.MapUserResponse(user) });
    }

    [HttpPost("refresh")]
    [AllowAnonymous]
    public async Task<ActionResult> Refresh()
    {
        if (!Request.Cookies.TryGetValue(RefreshCookieName, out var rawToken) || string.IsNullOrEmpty(rawToken))
        {
            return Unauthorized(new { message = "Yenileme oturumu bulunamadı." });
        }

        var tokenHash = AuthSecurityService.HashToken(rawToken);
        var row = await _context.RefreshTokens
            .Include(r => r.User)
                .ThenInclude(u => u!.Organization)
            .Include(r => r.User)
                .ThenInclude(u => u!.Team)
            .Include(r => r.User)
                .ThenInclude(u => u!.Permission)
            .FirstOrDefaultAsync(r => r.TokenHash == tokenHash);

        if (row == null || row.RevokedAt != null || row.ExpiresAt <= DateTime.UtcNow || row.User == null || !row.User.IsActive)
        {
            Response.Cookies.Delete(RefreshCookieName, new CookieOptions { Path = "/api/auth" });
            return Unauthorized(new { message = "Oturum süresi doldu." });
        }

        row.RevokedAt = DateTime.UtcNow;
        await _context.SaveChangesAsync();

        var accessToken = _authService.GenerateAccessToken(row.User);
        await IssueRefreshCookieAsync(row.User.Id);
        return Ok(new { accessToken, user = AuthSecurityService.MapUserResponse(row.User) });
    }

    [HttpPost("logout")]
    [AllowAnonymous]
    public async Task<ActionResult> Logout()
    {
        if (Request.Cookies.TryGetValue(RefreshCookieName, out var rawToken) && !string.IsNullOrEmpty(rawToken))
        {
            var tokenHash = AuthSecurityService.HashToken(rawToken);
            var row = await _context.RefreshTokens.Include(r => r.User).FirstOrDefaultAsync(r => r.TokenHash == tokenHash);
            if (row != null)
            {
                row.RevokedAt = DateTime.UtcNow;
                await _context.SaveChangesAsync();
                await AuthSecurityService.WriteAuditAsync(_context, row.User?.OrganizationId, row.UserId, row.User?.TeamId, "LOGOUT", "User", row.UserId.ToString(), "Oturum kapatıldı.", GetIp());
            }
        }
        Response.Cookies.Delete(RefreshCookieName, new CookieOptions { Path = "/api/auth" });
        return Ok(new { message = "Başarıyla çıkış yapıldı." });
    }

    [HttpGet("me")]
    [Authorize]
    public async Task<ActionResult<UserResponseDto>> Me()
    {
        var user = await GetCurrentUserAsync();
        if (user == null) return Unauthorized();
        return Ok(AuthSecurityService.MapUserResponse(user));
    }

    [HttpPost("change-password")]
    [Authorize]
    public async Task<ActionResult> ChangePassword([FromBody] ChangePasswordDto dto)
    {
        if (!ModelState.IsValid) return BadRequest(ModelState);

        var user = await GetCurrentUserAsync();
        if (user == null) return Unauthorized();

        if (!_authService.VerifyPassword(user, dto.CurrentPassword))
        {
            return Unauthorized(new { message = "Mevcut şifreniz hatalı." });
        }

        user.PasswordHash = _authService.HashPassword(user, dto.NewPassword);
        user.MustChangePassword = false;
        user.FailedLoginAttempts = 0;
        user.LockoutEnd = null;

        var activeTokens = await _context.RefreshTokens
            .Where(t => t.UserId == user.Id && t.RevokedAt == null)
            .ToListAsync();
        foreach (var t in activeTokens) t.RevokedAt = DateTime.UtcNow;

        await _context.SaveChangesAsync();

        var accessToken = _authService.GenerateAccessToken(user);
        await IssueRefreshCookieAsync(user.Id);
        await AuthSecurityService.WriteAuditAsync(_context, user.OrganizationId, user.Id, user.TeamId, "PASSWORD_CHANGED", "User", user.Id.ToString(), "Şifre güncellendi.", GetIp());

        return Ok(new { accessToken, user = AuthSecurityService.MapUserResponse(user) });
    }

    private async Task<User?> GetCurrentUserAsync()
    {
        var idClaim = User.FindFirstValue(ClaimTypes.NameIdentifier);
        var orgClaim = User.FindFirstValue("orgId");
        if (!int.TryParse(idClaim, out var userId) || !int.TryParse(orgClaim, out var orgId)) return null;
        return await _context.Users
            .Include(u => u.Organization)
            .Include(u => u.Team)
            .Include(u => u.Permission)
            .FirstOrDefaultAsync(u => u.Id == userId && u.OrganizationId == orgId && u.IsActive);
    }

    private async Task IssueRefreshCookieAsync(int userId)
    {
        var raw = AuthSecurityService.GenerateRefreshToken();
        _context.RefreshTokens.Add(new RefreshToken
        {
            UserId = userId,
            TokenHash = AuthSecurityService.HashToken(raw),
            ExpiresAt = DateTime.UtcNow.AddDays(AuthSecurityService.RefreshTokenDays),
            CreatedAt = DateTime.UtcNow
        });
        await _context.SaveChangesAsync();

        Response.Cookies.Append(RefreshCookieName, raw, new CookieOptions
        {
            HttpOnly = true,
            Secure = Request.IsHttps,
            SameSite = Request.IsHttps ? SameSiteMode.None : SameSiteMode.Lax,
            Path = "/api/auth",
            Expires = DateTimeOffset.UtcNow.AddDays(AuthSecurityService.RefreshTokenDays)
        });
    }

    private string? GetIp() => HttpContext.Connection.RemoteIpAddress?.ToString();
}
