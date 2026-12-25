using System.ComponentModel.DataAnnotations;

namespace Ashure.Backend.DTOs;

public class CreateWorkItemDto
{
    [Required(ErrorMessage = "Takım kimliği (TeamId) zorunludur.")]
    public int TeamId { get; set; }

    public int? SprintId { get; set; }

    public int? ParentId { get; set; }

    [Required(ErrorMessage = "İş öğesi türü (Type) zorunludur.")]
    [RegularExpression("^(Epic|Feature|UserStory|Task|Bug)$", ErrorMessage = "Tür sadece Epic, Feature, UserStory, Task veya Bug olabilir.")]
    public string Type { get; set; } = "Task";

    [Required(ErrorMessage = "Başlık zorunludur.")]
    [StringLength(300, MinimumLength = 2, ErrorMessage = "Başlık 2 ile 300 karakter arasında olmalıdır.")]
    public string Title { get; set; } = string.Empty;

    public string Description { get; set; } = string.Empty;

    public string? ExternalDependency { get; set; }

    public string? AcceptanceCriteria { get; set; }

    [Range(0, int.MaxValue, ErrorMessage = "Story Points negatif olamaz.")]
    public int? StoryPoints { get; set; }

    [Range(0, double.MaxValue, ErrorMessage = "Tahmini saat negatif olamaz.")]
    public double? EstimatedHours { get; set; }

    [RegularExpression("^(Critical|High|Medium|Low)$", ErrorMessage = "Öncelik sadece Critical, High, Medium veya Low olabilir.")]
    public string Priority { get; set; } = "Medium";

    [RegularExpression("^(New|Undone|Testing|Blocked|Closed)$", ErrorMessage = "Durum sadece New, Undone, Testing, Blocked veya Closed olabilir.")]
    public string Status { get; set; } = "New";

    public int? AssigneeUserId { get; set; }

    public List<InlineDependencyDto>? Dependencies { get; set; }
}

public class UpdateWorkItemDto
{
    [StringLength(300, MinimumLength = 2, ErrorMessage = "Başlık 2 ile 300 karakter arasında olmalıdır.")]
    public string? Title { get; set; }

    public string? Description { get; set; }

    public int? SprintId { get; set; }

    public int? ParentId { get; set; }

    public string? ExternalDependency { get; set; }

    public string? AcceptanceCriteria { get; set; }

    [Range(0, int.MaxValue, ErrorMessage = "Story Points negatif olamaz.")]
    public int? StoryPoints { get; set; }

    [Range(0, double.MaxValue, ErrorMessage = "Tahmini saat negatif olamaz.")]
    public double? EstimatedHours { get; set; }

    [RegularExpression("^(Critical|High|Medium|Low)$", ErrorMessage = "Öncelik sadece Critical, High, Medium veya Low olabilir.")]
    public string? Priority { get; set; }

    [RegularExpression("^(New|Undone|Testing|Blocked|Closed)$", ErrorMessage = "Durum sadece New, Undone, Testing, Blocked veya Closed olabilir.")]
    public string? Status { get; set; }

    public int? AssigneeUserId { get; set; }

    public List<InlineDependencyDto>? Dependencies { get; set; }
}

public class CreateWorkItemCommentDto
{
    [StringLength(120, ErrorMessage = "Yazar adı en fazla 120 karakter olabilir.")]
    public string? AuthorName { get; set; }

    [Required(ErrorMessage = "Yorum metni zorunludur.")]
    [StringLength(2000, MinimumLength = 1, ErrorMessage = "Yorum metni 1 ile 2000 karakter arasında olmalıdır.")]
    public string Content { get; set; } = string.Empty;
}
