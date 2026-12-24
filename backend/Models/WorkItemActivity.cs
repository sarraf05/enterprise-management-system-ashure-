namespace Ashure.Backend.Models;

/// <summary>
/// İş öğesi üzerinde gerçekleşen otomatik alan değişikliği kaydı.
/// </summary>
public class WorkItemActivity
{
    public int Id { get; set; }

    public int WorkItemId { get; set; }

    public string Action { get; set; } = "Updated";

    public string FieldName { get; set; } = string.Empty;

    public string? OldValue { get; set; }

    public string? NewValue { get; set; }

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    public WorkItem? WorkItem { get; set; }
}
