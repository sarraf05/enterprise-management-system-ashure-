using System.ComponentModel.DataAnnotations;

namespace Ashure.Backend.DTOs;

public class CreateDependencyDto
{
    [Required(ErrorMessage = "Hedef ekip seçimi zorunludur.")]
    public int TargetTeamId { get; set; }

    [Required(ErrorMessage = "Lütfen ihtiyaç açıklamasını giriniz.")]
    [StringLength(1000, MinimumLength = 1, ErrorMessage = "İhtiyaç açıklaması 1 ile 1000 karakter arasında olmalıdır.")]
    public string Description { get; set; } = string.Empty;
}

public class InlineDependencyDto
{
    [Required(ErrorMessage = "Hedef birim seçimi zorunludur.")]
    public int TargetTeamId { get; set; }

    public int? SourceWorkItemId { get; set; }

    [Required(ErrorMessage = "Lütfen ihtiyaç açıklamasını giriniz.")]
    [StringLength(1000, MinimumLength = 1, ErrorMessage = "İhtiyaç açıklaması 1 ile 1000 karakter arasında olmalıdır.")]
    public string Description { get; set; } = string.Empty;
}

public class UpdateDailyLimitDto
{
    [Range(1, 100, ErrorMessage = "Günlük puan limiti 1 ile 100 arasında olmalıdır.")]
    public int DailyLimit { get; set; }
}

public class UpdateDependencyStatusDto
{
    [Required(ErrorMessage = "Bağımlılık durumu zorunludur.")]
    [RegularExpression("^(Pending|InProgress|Resolved|Rejected)$", ErrorMessage = "Durum sadece Pending, InProgress, Resolved veya Rejected olabilir.")]
    public string Status { get; set; } = "Pending";
}
