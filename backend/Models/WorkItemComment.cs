namespace Ashure.Backend.Models;

/// <summary>
/// Bir iş öğesi altındaki kullanıcı yorumu.
/// </summary>
public class WorkItemComment
{
    public int Id { get; set; }

    public int WorkItemId { get; set; }

    public string AuthorName { get; set; } = "Ekip Üyesi";

    public string Content { get; set; } = string.Empty;

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    public WorkItem? WorkItem { get; set; }
}
