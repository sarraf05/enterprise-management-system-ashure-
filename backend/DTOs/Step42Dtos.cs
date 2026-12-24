using System.ComponentModel.DataAnnotations;

namespace Ashure.Backend.DTOs;

public class CreateDependencyDto
{
    [Required(ErrorMessage = "Hedef ekip seçimi zorunludur.")]
    public int TargetTeamId { get; set; }

    [Required(ErrorMessage = "Bağımlılık açıklaması zorunludur.")]
    [StringLength(1000, MinimumLength = 2, ErrorMessage = "Bağımlılık açıklaması 2 ile 1000 karakter arasında olmalıdır.")]
    public string Description { get; set; } = string.Empty;
}

public class UpdateDependencyStatusDto
{
    [Required(ErrorMessage = "Bağımlılık durumu zorunludur.")]
    [RegularExpression("^(Pending|InProgress|Resolved|Rejected)$", ErrorMessage = "Durum sadece Pending, InProgress, Resolved veya Rejected olabilir.")]
    public string Status { get; set; } = "Pending";
}
