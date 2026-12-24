using System.ComponentModel.DataAnnotations;

namespace Ashure.Backend.DTOs;

public class LoginRequestDto
{
    public string? Username { get; set; }
    public string? Email { get; set; }

    [Required]
    public string Password { get; set; } = string.Empty;
}

public class RegisterCompanyDto
{
    [Required, MinLength(2), MaxLength(160)]
    public string CompanyName { get; set; } = string.Empty;

    [Required, MinLength(2), MaxLength(120)]
    public string FullName { get; set; } = string.Empty;

    [Required, MinLength(3), MaxLength(50)]
    public string Username { get; set; } = string.Empty;

    [Required, EmailAddress, MaxLength(160)]
    public string Email { get; set; } = string.Empty;

    [Required, MinLength(8), MaxLength(128)]
    public string Password { get; set; } = string.Empty;
}

public class ChangePasswordDto
{
    [Required]
    public string CurrentPassword { get; set; } = string.Empty;

    [Required, MinLength(8), MaxLength(128)]
    public string NewPassword { get; set; } = string.Empty;
}

public class CreateUserDto
{
    [Required, MinLength(2), MaxLength(120)]
    public string FullName { get; set; } = string.Empty;

    [Required, MinLength(3), MaxLength(50)]
    public string Username { get; set; } = string.Empty;

    [Required, EmailAddress, MaxLength(160)]
    public string Email { get; set; } = string.Empty;

    [Required, MinLength(8), MaxLength(128)]
    public string Password { get; set; } = string.Empty;

    [Required]
    public string Role { get; set; } = "Member";

    public int? TeamId { get; set; }

    public UpdatePermissionsDto? Permissions { get; set; }
}

public class UpdateUserStatusDto
{
    public bool IsActive { get; set; }
}

public class ResetPasswordDto
{
    [Required, MinLength(8), MaxLength(128)]
    public string NewPassword { get; set; } = string.Empty;
}

public class UpdatePermissionsDto
{
    public bool? CanCreateEpic { get; set; }
    public bool? CanCreateFeature { get; set; }
    public bool? CanCreateUserStory { get; set; }
    public bool? CanCreateSprint { get; set; }
    public bool? CanManageDependencies { get; set; }
}

public class UserPermissionsDto
{
    public bool CanCreateEpic { get; set; }
    public bool CanCreateFeature { get; set; }
    public bool CanCreateUserStory { get; set; }
    public bool CanCreateSprint { get; set; }
    public bool CanManageDependencies { get; set; }
}

public class UserResponseDto
{
    public int Id { get; set; }
    public int OrganizationId { get; set; }
    public string OrganizationName { get; set; } = string.Empty;
    public string OrganizationSlug { get; set; } = string.Empty;
    public int? TeamId { get; set; }
    public string? TeamName { get; set; }
    public string Username { get; set; } = string.Empty;
    public string Email { get; set; } = string.Empty;
    public string FullName { get; set; } = string.Empty;
    public string Role { get; set; } = "Member";
    public bool IsActive { get; set; }
    public bool MustChangePassword { get; set; }
    public int FailedLoginAttempts { get; set; }
    public DateTime? LockoutEnd { get; set; }
    public DateTime CreatedAt { get; set; }
    public UserPermissionsDto Permissions { get; set; } = new();
}
