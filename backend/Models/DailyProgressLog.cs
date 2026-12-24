using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace Ashure.Backend.Models;

[Table("DailyProgressLogs")]
public class DailyProgressLog
{
    [Key]
    public int Id { get; set; }

    public int OrganizationId { get; set; }

    public int UserId { get; set; }

    /// <summary>
    /// ISO tarih formatı: YYYY-MM-DD
    /// </summary>
    [Required]
    [MaxLength(10)]
    public string Date { get; set; } = string.Empty;

    public int CompletedPoints { get; set; } = 0;

    public int DailyLimit { get; set; } = 5;

    public bool IsBelowLimit { get; set; } = false;

    [ForeignKey(nameof(OrganizationId))]
    public Organization? Organization { get; set; }

    [ForeignKey(nameof(UserId))]
    public User? User { get; set; }
}
