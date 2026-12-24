namespace Ashure.Backend.Models;

/// <summary>
/// Bir ekibe ait zaman dilimli çalışma periyodu (Sprint).
/// </summary>
public class Sprint
{
    public int Id { get; set; }

    public int OrganizationId { get; set; } = 1;

    public int TeamId { get; set; }

    public string Name { get; set; } = string.Empty;

    public DateTime StartDate { get; set; } = DateTime.UtcNow;

    public DateTime EndDate { get; set; } = DateTime.UtcNow.AddDays(14);

    public bool IsActive { get; set; } = true;

    public bool IsClosed { get; set; } = false;

    public DateTime? ClosedAt { get; set; }

    // Navigation Properties
    public Organization? Organization { get; set; }

    public Team? Team { get; set; }

    public ICollection<WorkItem> WorkItems { get; set; } = new List<WorkItem>();
}
