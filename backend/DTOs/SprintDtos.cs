using System.ComponentModel.DataAnnotations;

namespace Ashure.Backend.DTOs;

public class CreateSprintDto
{
    [Required(ErrorMessage = "Takım kimliği (TeamId) zorunludur.")]
    public int TeamId { get; set; }

    [Required(ErrorMessage = "Sprint adı zorunludur.")]
    [StringLength(100, ErrorMessage = "Sprint adı en fazla 100 karakter olabilir.")]
    public string Name { get; set; } = string.Empty;

    public DateTime? StartDate { get; set; }

    public DateTime? EndDate { get; set; }

    public bool IsActive { get; set; } = true;

    public List<InlineDependencyDto>? Dependencies { get; set; }
}

public class UpdateSprintDto
{
    public string? Name { get; set; }
    public DateTime? StartDate { get; set; }
    public DateTime? EndDate { get; set; }
    public bool? IsActive { get; set; }
    public bool? IsClosed { get; set; }
    public DateTime? ClosedAt { get; set; }
}

public class CloseSprintDto
{
    /// <summary>
    /// Tamamlanmamış işlerin aktarılacağı açık hedef sprint ID. Null ise Backlog'a taşınır.
    /// </summary>
    public int? TargetSprintId { get; set; }
}
