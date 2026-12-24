using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;
using System.Text.Json.Serialization;

namespace Ashure.Backend.Models;

[Table("Users")]
public class User
{
    [Key]
    public int Id { get; set; }

    public int OrganizationId { get; set; }

    public int? TeamId { get; set; }

    [Required]
    [MaxLength(50)]
    public string Username { get; set; } = string.Empty;

    [Required]
    [MaxLength(160)]
    public string Email { get; set; } = string.Empty;

    [Required]
    [MaxLength(120)]
    public string FullName { get; set; } = string.Empty;

    [Required]
    [JsonIgnore]
    public string PasswordHash { get; set; } = string.Empty;

    [Required]
    [MaxLength(20)]
    public string Role { get; set; } = "Member"; // Patron, Leader, Member

    public bool IsActive { get; set; } = true;

    public bool MustChangePassword { get; set; } = true;

    public int FailedLoginAttempts { get; set; } = 0;

    public DateTime? LockoutEnd { get; set; }

    public int DailyLimit { get; set; } = 5;

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    [ForeignKey(nameof(OrganizationId))]
    public Organization? Organization { get; set; }

    [ForeignKey(nameof(TeamId))]
    public Team? Team { get; set; }

    public UserPermission? Permission { get; set; }

    [JsonIgnore]
    public ICollection<RefreshToken> RefreshTokens { get; set; } = new List<RefreshToken>();
}
