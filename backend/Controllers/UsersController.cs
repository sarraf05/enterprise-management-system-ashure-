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
[Route("api")]
[Authorize]
public class UsersController : ControllerBase
{
    private readonly AppDbContext _context;
    private readonly AuthSecurityService _authService;

    public UsersController(AppDbContext context, AuthSecurityService authService)
    {
        _context = context;
        _authService = authService;
    }

    [HttpGet("users")]
    public async Task<ActionResult<IEnumerable<UserResponseDto>>> GetUsers()
    {
        var actor = await GetCurrentUserAsync();
        if (actor == null) return Unauthorized();
        if (actor.Role is not ("Patron" or "Leader")) return Forbid();

        var query = _context.Users
            .Include(u => u.Organization)
            .Include(u => u.Team)
            .Include(u => u.Permission)
            .AsNoTracking()
            .Where(u => u.OrganizationId == actor.OrganizationId);

        if (actor.Role == "Leader")
        {
            query = query.Where(u => u.TeamId == actor.TeamId);
        }

        var users = await query.OrderBy(u => u.Role).ThenBy(u => u.CreatedAt).ToListAsync();
        return Ok(users.Select(AuthSecurityService.MapUserResponse));
    }

    [HttpPost("users")]
    public async Task<ActionResult<UserResponseDto>> CreateUser([FromBody] CreateUserDto dto)
    {
        if (!ModelState.IsValid) return BadRequest(ModelState);
        var actor = await GetCurrentUserAsync();
        if (actor == null) return Unauthorized();
        if (actor.Role is not ("Patron" or "Leader"))
        {
            return StatusCode(403, new { message = "Kullanıcı oluşturma yetkiniz yok." });
        }

        var role = dto.Role.Trim();
        int? teamId = dto.TeamId;
        if (actor.Role == "Leader")
        {
            if (role != "Member")
            {
                return StatusCode(403, new { message = "Takım Lideri yalnızca kendi ekibine Üye (Member) ekleyebilir; Yönetici/Lider rolü atayamaz." });
            }
            if (dto.TeamId.HasValue && dto.TeamId.Value != actor.TeamId)
            {
                return StatusCode(403, new { message = "Takım Lideri yalnızca kendi ekibine kullanıcı ekleyebilir." });
            }
            teamId = actor.TeamId;
        }
        else if (role == "Patron")
        {
            teamId = null;
        }

        if (role != "Patron")
        {
            if (!teamId.HasValue) return BadRequest(new { message = "Leader ve Member rolleri için bir ekip seçilmelidir." });
            var validTeam = await _context.Teams.AnyAsync(t => t.Id == teamId.Value && t.OrganizationId == actor.OrganizationId);
            if (!validTeam) return NotFound(new { message = "Seçilen ekip şirketinizde bulunamadı." });
        }

        var username = dto.Username.Trim().ToLowerInvariant();
        var email = dto.Email.Trim().ToLowerInvariant();
        var exists = await _context.Users.AnyAsync(u => u.Username.ToLower() == username || u.Email.ToLower() == email);
        if (exists) return Conflict(new { message = "Bu kullanıcı adı veya e-posta zaten kayıtlı." });

        var newUser = new User
        {
            OrganizationId = actor.OrganizationId,
            TeamId = teamId,
            Username = username,
            Email = email,
            FullName = dto.FullName.Trim(),
            Role = role,
            IsActive = true,
            MustChangePassword = true,
            CreatedAt = DateTime.UtcNow
        };
        newUser.PasswordHash = _authService.HashPassword(newUser, dto.Password);

        _context.Users.Add(newUser);
        await _context.SaveChangesAsync();

        var isElevated = role is "Patron" or "Leader";
        _context.UserPermissions.Add(new UserPermission
        {
            UserId = newUser.Id,
            CanCreateEpic = isElevated || (dto.Permissions?.CanCreateEpic ?? false),
            CanCreateFeature = isElevated || (dto.Permissions?.CanCreateFeature ?? false),
            CanCreateUserStory = isElevated || (dto.Permissions?.CanCreateUserStory ?? false),
            CanCreateSprint = isElevated || (dto.Permissions?.CanCreateSprint ?? false),
            CanManageDependencies = isElevated || (dto.Permissions?.CanManageDependencies ?? false)
        });
        await _context.SaveChangesAsync();

        await AuthSecurityService.WriteAuditAsync(_context, actor.OrganizationId, actor.Id, teamId, "USER_CREATED", "User", newUser.Id.ToString(), $"{username} ({role}) oluşturuldu.", HttpContext.Connection.RemoteIpAddress?.ToString());

        var loaded = await _context.Users.Include(u => u.Organization).Include(u => u.Team).Include(u => u.Permission).FirstAsync(u => u.Id == newUser.Id);
        return StatusCode(201, AuthSecurityService.MapUserResponse(loaded));
    }

    [HttpPut("users/{id:int}/status")]
    public async Task<ActionResult<UserResponseDto>> UpdateUserStatus(int id, [FromBody] UpdateUserStatusDto dto)
    {
        var actor = await GetCurrentUserAsync();
        if (actor == null) return Unauthorized();
        if (actor.Role is not ("Patron" or "Leader")) return Forbid();

        var target = await _context.Users.Include(u => u.Organization).Include(u => u.Team).Include(u => u.Permission)
            .FirstOrDefaultAsync(u => u.Id == id && u.OrganizationId == actor.OrganizationId);
        if (target == null) return NotFound();
        if (target.Id == actor.Id) return BadRequest(new { message = "Kendi hesabınızı pasife alamazsınız." });
        if (actor.Role == "Leader" && (target.Role != "Member" || target.TeamId != actor.TeamId)) return Forbid();

        target.IsActive = dto.IsActive;
        if (!dto.IsActive)
        {
            var tokens = await _context.RefreshTokens.Where(t => t.UserId == id && t.RevokedAt == null).ToListAsync();
            foreach (var t in tokens) t.RevokedAt = DateTime.UtcNow;
        }
        await _context.SaveChangesAsync();

        await AuthSecurityService.WriteAuditAsync(_context, actor.OrganizationId, actor.Id, target.TeamId, "USER_STATUS_CHANGED", "User", id.ToString(), $"Durum: {(dto.IsActive ? "Aktif" : "Pasif")}", HttpContext.Connection.RemoteIpAddress?.ToString());
        return Ok(AuthSecurityService.MapUserResponse(target));
    }

    [HttpPost("users/{id:int}/reset-password")]
    public async Task<ActionResult<UserResponseDto>> ResetPassword(int id, [FromBody] ResetPasswordDto dto)
    {
        if (!ModelState.IsValid) return BadRequest(ModelState);
        var actor = await GetCurrentUserAsync();
        if (actor == null) return Unauthorized();
        if (actor.Role is not ("Patron" or "Leader")) return Forbid();

        var target = await _context.Users.Include(u => u.Organization).Include(u => u.Team).Include(u => u.Permission)
            .FirstOrDefaultAsync(u => u.Id == id && u.OrganizationId == actor.OrganizationId);
        if (target == null) return NotFound();
        if (actor.Role == "Leader" && (target.Role != "Member" || target.TeamId != actor.TeamId)) return Forbid();

        target.PasswordHash = _authService.HashPassword(target, dto.NewPassword);
        target.MustChangePassword = true;
        target.FailedLoginAttempts = 0;
        target.LockoutEnd = null;
        var tokens = await _context.RefreshTokens.Where(t => t.UserId == id && t.RevokedAt == null).ToListAsync();
        foreach (var t in tokens) t.RevokedAt = DateTime.UtcNow;
        await _context.SaveChangesAsync();

        await AuthSecurityService.WriteAuditAsync(_context, actor.OrganizationId, actor.Id, target.TeamId, "PASSWORD_RESET", "User", id.ToString(), $"{target.Username} şifresi sıfırlandı.", HttpContext.Connection.RemoteIpAddress?.ToString());
        return Ok(AuthSecurityService.MapUserResponse(target));
    }

    [HttpPut("users/{id:int}/permissions")]
    public async Task<ActionResult<UserResponseDto>> UpdatePermissions(int id, [FromBody] UpdatePermissionsDto dto)
    {
        var actor = await GetCurrentUserAsync();
        if (actor == null) return Unauthorized();
        if (actor.Role is not ("Patron" or "Leader")) return Forbid();

        var target = await _context.Users.Include(u => u.Organization).Include(u => u.Team).Include(u => u.Permission)
            .FirstOrDefaultAsync(u => u.Id == id && u.OrganizationId == actor.OrganizationId);
        if (target == null) return NotFound();
        if (target.Role != "Member") return BadRequest(new { message = "Patron ve Leader rolleri zaten tam yetkiye sahiptir." });
        if (actor.Role == "Leader" && target.TeamId != actor.TeamId) return Forbid();

        target.Permission ??= new UserPermission { UserId = id };
        if (dto.CanCreateEpic.HasValue) target.Permission.CanCreateEpic = dto.CanCreateEpic.Value;
        if (dto.CanCreateFeature.HasValue) target.Permission.CanCreateFeature = dto.CanCreateFeature.Value;
        if (dto.CanCreateUserStory.HasValue) target.Permission.CanCreateUserStory = dto.CanCreateUserStory.Value;
        if (dto.CanCreateSprint.HasValue) target.Permission.CanCreateSprint = dto.CanCreateSprint.Value;
        if (dto.CanManageDependencies.HasValue) target.Permission.CanManageDependencies = dto.CanManageDependencies.Value;

        await _context.SaveChangesAsync();
        await AuthSecurityService.WriteAuditAsync(_context, actor.OrganizationId, actor.Id, target.TeamId, "PERMISSIONS_UPDATED", "User", id.ToString(), $"{target.Username} izinleri güncellendi.", HttpContext.Connection.RemoteIpAddress?.ToString());
        return Ok(AuthSecurityService.MapUserResponse(target));
    }

    [HttpPatch("users/{id:int}/daily-limit")]
    public async Task<ActionResult<UserResponseDto>> UpdateDailyLimit(int id, [FromBody] UpdateDailyLimitDto dto)
    {
        if (!ModelState.IsValid) return BadRequest(ModelState);
        var actor = await GetCurrentUserAsync();
        if (actor == null) return Unauthorized();
        if (actor.Role is not ("Patron" or "Leader")) return Forbid();

        var target = await _context.Users.Include(u => u.Organization).Include(u => u.Team).Include(u => u.Permission)
            .FirstOrDefaultAsync(u => u.Id == id && u.OrganizationId == actor.OrganizationId);
        if (target == null) return NotFound(new { message = "Kullanıcı bulunamadı." });
        if (actor.Role == "Leader" && (target.Role != "Member" || target.TeamId != actor.TeamId)) return Forbid();

        target.DailyLimit = dto.DailyLimit;
        await _context.SaveChangesAsync();
        await AuthSecurityService.WriteAuditAsync(_context, actor.OrganizationId, actor.Id, target.TeamId, "DAILY_LIMIT_UPDATED", "User", id.ToString(), $"{target.Username} günlük puan limiti {dto.DailyLimit} SP olarak güncellendi.", HttpContext.Connection.RemoteIpAddress?.ToString());
        return Ok(AuthSecurityService.MapUserResponse(target));
    }

    [HttpGet("audit-logs")]
    public async Task<ActionResult> GetAuditLogs([FromQuery] int limit = 50, CancellationToken ct = default)
    {
        var actor = await GetCurrentUserAsync();
        if (actor == null) return Unauthorized();
        if (actor.Role is not ("Patron" or "Leader")) return Forbid();

        var clamped = Math.Clamp(limit, 1, 50);
        var query = _context.AuditLogs
            .Include(a => a.User)
            .AsNoTracking()
            .Where(a => a.OrganizationId == actor.OrganizationId);
        if (actor.Role == "Leader")
        {
            query = query.Where(a => a.TeamId == actor.TeamId);
        }

        var logs = await query
            .OrderByDescending(a => a.CreatedAt)
            .ThenByDescending(a => a.Id)
            .Take(clamped)
            .Select(a => new
            {
                a.Id,
                a.OrganizationId,
                a.UserId,
                UserName = a.User != null ? a.User.FullName : "Sistem",
                UserRole = a.User != null ? a.User.Role : null,
                a.TeamId,
                a.Action,
                a.TargetType,
                a.TargetId,
                a.Details,
                a.IpAddress,
                a.CreatedAt
            })
            .ToListAsync(ct);

        return Ok(logs);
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
}
