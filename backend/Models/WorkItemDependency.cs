using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace Ashure.Backend.Models;

[Table("WorkItemDependencies")]
public class WorkItemDependency
{
    [Key]
    public int Id { get; set; }

    public int OrganizationId { get; set; }

    public int? SourceWorkItemId { get; set; }

    public int? SourceSprintId { get; set; }

    public int SourceTeamId { get; set; }

    public int TargetTeamId { get; set; }

    [Required]
    [MaxLength(1000)]
    public string Description { get; set; } = string.Empty;

    /// <summary>
    /// Pending | InProgress | Resolved | Rejected
    /// </summary>
    [Required]
    [MaxLength(30)]
    public string Status { get; set; } = "Pending";

    public int? ResolvedByUserId { get; set; }

    public DateTime? ResolvedAt { get; set; }

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    [ForeignKey(nameof(OrganizationId))]
    public Organization? Organization { get; set; }

    [ForeignKey(nameof(SourceWorkItemId))]
    public WorkItem? SourceWorkItem { get; set; }

    [ForeignKey(nameof(SourceSprintId))]
    public Sprint? SourceSprint { get; set; }

    [ForeignKey(nameof(SourceTeamId))]
    public Team? SourceTeam { get; set; }

    [ForeignKey(nameof(TargetTeamId))]
    public Team? TargetTeam { get; set; }

    [ForeignKey(nameof(ResolvedByUserId))]
    public User? ResolvedByUser { get; set; }
}
