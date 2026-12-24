using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace Ashure.Backend.Models;

[Table("Notifications")]
public class Notification
{
    [Key]
    public int Id { get; set; }

    public int OrganizationId { get; set; }

    public int UserId { get; set; }

    [Required]
    [MaxLength(60)]
    public string Type { get; set; } = "Info";

    [Required]
    [MaxLength(180)]
    public string Title { get; set; } = string.Empty;

    [Required]
    [MaxLength(1000)]
    public string Message { get; set; } = string.Empty;

    public int? RelatedWorkItemId { get; set; }

    [MaxLength(160)]
    public string? WindowKey { get; set; }

    public bool IsRead { get; set; } = false;

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    [ForeignKey(nameof(OrganizationId))]
    public Organization? Organization { get; set; }

    [ForeignKey(nameof(UserId))]
    public User? User { get; set; }
}
