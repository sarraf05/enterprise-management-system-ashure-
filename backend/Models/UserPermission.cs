using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;
using System.Text.Json.Serialization;

namespace Ashure.Backend.Models;

[Table("UserPermissions")]
public class UserPermission
{
    [Key]
    public int Id { get; set; }

    public int UserId { get; set; }

    public bool CanCreateEpic { get; set; } = false;

    public bool CanCreateFeature { get; set; } = false;

    public bool CanCreateUserStory { get; set; } = false;

    public bool CanCreateSprint { get; set; } = false;

    public bool CanManageDependencies { get; set; } = false;

    [ForeignKey(nameof(UserId))]
    [JsonIgnore]
    public User? User { get; set; }
}
