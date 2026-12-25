using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Identity;
using Microsoft.IdentityModel.Tokens;
using Ashure.Backend.Data;
using Ashure.Backend.DTOs;
using Ashure.Backend.Models;

namespace Ashure.Backend.Services;

public class AuthSecurityService
{
    private readonly PasswordHasher<User> _passwordHasher = new();
    private readonly string _jwtSecret;
    public const int AccessTokenMinutes = 15;
    public const int RefreshTokenDays = 7;

    private const int MinJwtSecretBytes = 32;
    private static readonly HashSet<string> DisallowedSecrets = new(StringComparer.OrdinalIgnoreCase)
    {
        "changeme", "secret", "default", "your-secret-key", "supersecret", "ashure-secret", "development-secret"
    };

    public AuthSecurityService(IConfiguration configuration, IHostEnvironment? env = null)
    {
        var configured = (Environment.GetEnvironmentVariable("JWT_SECRET") ?? configuration["JWT_SECRET"] ?? string.Empty).Trim();
        var isProduction = env != null && !env.IsDevelopment();

        if (!string.IsNullOrEmpty(configured))
        {
            if (DisallowedSecrets.Contains(configured) || Encoding.UTF8.GetByteCount(configured) < MinJwtSecretBytes)
            {
                if (isProduction)
                {
                    throw new InvalidOperationException(
                        $"JWT_SECRET en az {MinJwtSecretBytes} byte uzunluğunda ve tahmin edilemez bir değer olmalıdır.");
                }
            }
            else
            {
                _jwtSecret = configured;
                return;
            }
        }

        if (isProduction)
        {
            throw new InvalidOperationException(
                $"JWT_SECRET ortam değişkeni üretim ortamında zorunludur (en az {MinJwtSecretBytes} byte).");
        }

        _jwtSecret = Convert.ToBase64String(RandomNumberGenerator.GetBytes(48));
    }

    public SymmetricSecurityKey GetSigningKey() =>
        new(Encoding.UTF8.GetBytes(_jwtSecret));

    public string HashPassword(User user, string password) =>
        _passwordHasher.HashPassword(user, password);

    public bool VerifyPassword(User user, string password) =>
        _passwordHasher.VerifyPassword(user, user.PasswordHash, password) != PasswordVerificationResult.Failed;

    public string GenerateAccessToken(User user)
    {
        var claims = new List<Claim>
        {
            new(JwtRegisteredClaimNames.Sub, user.Id.ToString()),
            new(ClaimTypes.NameIdentifier, user.Id.ToString()),
            new("orgId", user.OrganizationId.ToString()),
            new(ClaimTypes.Name, user.Username),
            new(ClaimTypes.Role, user.Role),
            new("mcp", user.MustChangePassword ? "true" : "false")
        };

        if (user.TeamId.HasValue)
        {
            claims.Add(new Claim("teamId", user.TeamId.Value.ToString()));
        }

        var creds = new SigningCredentials(GetSigningKey(), SecurityAlgorithms.HmacSha256);
        var token = new JwtSecurityToken(
            claims: claims,
            expires: DateTime.UtcNow.AddMinutes(AccessTokenMinutes),
            signingCredentials: creds
        );

        return new JwtSecurityTokenHandler().WriteToken(token);
    }

    public static string GenerateRefreshToken() =>
        Convert.ToHexString(RandomNumberGenerator.GetBytes(48)).ToLowerInvariant();

    public static string HashToken(string rawToken)
    {
        var bytes = SHA256.HashData(Encoding.UTF8.GetBytes(rawToken));
        return Convert.ToHexString(bytes).ToLowerInvariant();
    }

    public static UserPermissionsDto MapPermissions(User user)
    {
        if (user.Role is "Patron" or "Leader")
        {
            return new UserPermissionsDto
            {
                CanCreateEpic = true,
                CanCreateFeature = true,
                CanCreateUserStory = true,
                CanCreateSprint = true,
                CanManageDependencies = true
            };
        }

        return new UserPermissionsDto
        {
            CanCreateEpic = user.Permission?.CanCreateEpic ?? false,
            CanCreateFeature = user.Permission?.CanCreateFeature ?? false,
            CanCreateUserStory = user.Permission?.CanCreateUserStory ?? false,
            CanCreateSprint = user.Permission?.CanCreateSprint ?? false,
            CanManageDependencies = user.Permission?.CanManageDependencies ?? false
        };
    }

    public static UserResponseDto MapUserResponse(User user) => new()
    {
        Id = user.Id,
        OrganizationId = user.OrganizationId,
        OrganizationName = user.Organization?.Name ?? string.Empty,
        OrganizationSlug = user.Organization?.Slug ?? string.Empty,
        TeamId = user.TeamId,
        TeamName = user.Team?.Name,
        Username = user.Username,
        Email = user.Email,
        FullName = user.FullName,
        Role = user.Role,
        IsActive = user.IsActive,
        MustChangePassword = user.MustChangePassword,
        FailedLoginAttempts = user.FailedLoginAttempts,
        LockoutEnd = user.LockoutEnd,
        CreatedAt = user.CreatedAt,
        Permissions = MapPermissions(user)
    };

    public static async Task WriteAuditAsync(
        AppDbContext context,
        int? organizationId,
        int? userId,
        int? teamId,
        string action,
        string? targetType = null,
        string? targetId = null,
        string? details = null,
        string? ipAddress = null)
    {
        context.AuditLogs.Add(new AuditLog
        {
            OrganizationId = organizationId,
            UserId = userId,
            TeamId = teamId,
            Action = action,
            TargetType = targetType,
            TargetId = targetId,
            Details = details?.Length > 500 ? details[..500] : details,
            IpAddress = ipAddress,
            CreatedAt = DateTime.UtcNow
        });
        await context.SaveChangesAsync();
    }

    public static bool CanAccessTeam(User user, Team team) =>
        team.OrganizationId == user.OrganizationId
        && (user.Role == "Patron" || (user.TeamId.HasValue && user.TeamId.Value == team.Id));

    public static string GenerateSlug(string companyName)
    {
        var map = new Dictionary<char, char>
        {
            ['ç'] = 'c', ['Ç'] = 'c', ['ğ'] = 'g', ['Ğ'] = 'g',
            ['ı'] = 'i', ['İ'] = 'i', ['ö'] = 'o', ['Ö'] = 'o',
            ['ş'] = 's', ['Ş'] = 's', ['ü'] = 'u', ['Ü'] = 'u'
        };
        var sb = new StringBuilder();
        var prevDash = false;
        foreach (var ch in companyName.Trim())
        {
            var c = map.TryGetValue(ch, out var mapped) ? mapped : char.ToLowerInvariant(ch);
            if (char.IsAsciiLetterOrDigit(c))
            {
                sb.Append(c);
                prevDash = false;
            }
            else if (!prevDash && sb.Length > 0)
            {
                sb.Append('-');
                prevDash = true;
            }
        }
        var slug = sb.ToString().Trim('-');
        return string.IsNullOrEmpty(slug) ? $"org-{Convert.ToHexString(RandomNumberGenerator.GetBytes(3)).ToLowerInvariant()}" : slug[..Math.Min(slug.Length, 60)];
    }

    public static bool CanPerformWorkItemTypeAction(User user, string type)
    {
        if (user.Role is "Patron" or "Leader") return true;
        var perms = MapPermissions(user);
        return type switch
        {
            "Epic" => perms.CanCreateEpic,
            "Feature" => perms.CanCreateFeature,
            "UserStory" => perms.CanCreateUserStory,
            _ => true
        };
    }
}
