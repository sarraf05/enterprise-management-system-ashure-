using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Ashure.Backend.Data;
using Ashure.Backend.DTOs;
using Ashure.Backend.Models;
using Ashure.Backend.Services;

namespace Ashure.Backend.Controllers;

[ApiController]
[Route("api")]
[Authorize]
public class WorkItemsController : ControllerBase
{
    private readonly AppDbContext _context;
    private readonly ILogger<WorkItemsController> _logger;

    public WorkItemsController(AppDbContext context, ILogger<WorkItemsController> logger)
    {
        _context = context;
        _logger = logger;
    }

    /// <summary>
    /// GET /api/teams/{teamId}/workitems
    /// Belirtilen ekibe ait tüm iş öğelerini listeler.
    /// </summary>
    [HttpGet("teams/{teamId:int}/workitems")]
    public async Task<ActionResult<IEnumerable<WorkItem>>> GetTeamWorkItems(int teamId)
    {
        var user = await GetCurrentUserAsync();
        if (user == null) return Unauthorized();

        var team = await _context.Teams.AsNoTracking()
            .FirstOrDefaultAsync(t => t.Id == teamId && t.OrganizationId == user.OrganizationId);
        if (team == null) return NotFound(new { message = $"ID'si {teamId} olan ekip bulunamadı." });
        if (!AuthSecurityService.CanAccessTeam(user, team)) return Forbid();

        var workItems = await _context.WorkItems
            .AsNoTracking()
            .Include(w => w.AssigneeUser)
            .Where(w => w.TeamId == teamId && w.OrganizationId == user.OrganizationId)
            .OrderBy(w => w.CreatedAt)
            .ToListAsync();

        var unresolvedCounts = await _context.WorkItemDependencies.AsNoTracking()
            .Where(d => d.OrganizationId == user.OrganizationId && d.SourceTeamId == teamId && d.SourceWorkItemId.HasValue && d.Status != "Resolved")
            .GroupBy(d => d.SourceWorkItemId!.Value)
            .Select(g => new { WorkItemId = g.Key, Count = g.Count() })
            .ToDictionaryAsync(x => x.WorkItemId, x => x.Count);

        return Ok(workItems.Select(w => MapWorkItemResponse(w, unresolvedCounts.TryGetValue(w.Id, out var c) ? c : 0)));
    }

    /// <summary>
    /// GET /api/workitems/{id}
    /// Tek bir iş öğesinin detaylarını getirir.
    /// </summary>
    [HttpGet("workitems/{id:int}")]
    public async Task<ActionResult<WorkItem>> GetWorkItem(int id)
    {
        var user = await GetCurrentUserAsync();
        if (user == null) return Unauthorized();

        var item = await _context.WorkItems
            .Include(w => w.Children)
            .FirstOrDefaultAsync(w => w.Id == id && w.OrganizationId == user.OrganizationId);

        if (item == null)
        {
            return NotFound(new { message = $"ID'si {id} olan iş öğesi bulunamadı." });
        }
        var team = await _context.Teams.AsNoTracking()
            .FirstOrDefaultAsync(t => t.Id == item.TeamId && t.OrganizationId == user.OrganizationId);
        if (team == null || !AuthSecurityService.CanAccessTeam(user, team)) return Forbid();

        return Ok(item);
    }

    /// <summary>
    /// POST /api/workitems
    /// Yeni bir Epic, Feature, UserStory veya Task ekler.
    /// </summary>
    [HttpPost("workitems")]
    public async Task<ActionResult<WorkItem>> CreateWorkItem([FromBody] CreateWorkItemDto dto)
    {
        if (!ModelState.IsValid)
        {
            return BadRequest(ModelState);
        }

        var user = await GetCurrentUserAsync();
        if (user == null) return Unauthorized();

        var team = await _context.Teams.AsNoTracking()
            .FirstOrDefaultAsync(t => t.Id == dto.TeamId && t.OrganizationId == user.OrganizationId);
        if (team == null)
        {
            return NotFound(new { message = $"ID'si {dto.TeamId} olan ekip bulunamadı." });
        }
        if (!AuthSecurityService.CanAccessTeam(user, team)) return Forbid();
        if (!AuthSecurityService.CanPerformWorkItemTypeAction(user, dto.Type))
        {
            return StatusCode(403, new { message = $"{dto.Type} oluşturma yetkiniz bulunmuyor." });
        }
        if (!string.IsNullOrWhiteSpace(dto.ExternalDependency) && user.Role == "Member" && !AuthSecurityService.MapPermissions(user).CanManageDependencies)
        {
            return StatusCode(403, new { message = "Dış bağımlılık ekleme yetkiniz bulunmuyor." });
        }

        if (dto.ParentId.HasValue)
        {
            var parentExists = await _context.WorkItems.AnyAsync(w =>
                w.Id == dto.ParentId.Value &&
                w.OrganizationId == user.OrganizationId &&
                w.TeamId == dto.TeamId);
            if (!parentExists)
            {
                return BadRequest(new { message = $"Belirtilen üst öğe (ParentId: {dto.ParentId}) bulunamadı." });
            }
        }

        if (dto.SprintId.HasValue)
        {
            var sprint = await _context.Sprints.FirstOrDefaultAsync(s =>
                s.Id == dto.SprintId.Value &&
                s.OrganizationId == user.OrganizationId &&
                s.TeamId == dto.TeamId);
            if (sprint == null)
            {
                return BadRequest(new { message = $"Belirtilen Sprint (SprintId: {dto.SprintId}) bulunamadı." });
            }
            if (sprint.IsClosed)
            {
                return BadRequest(new { message = "Kapatılmış bir sprinte yeni iş öğesi eklenemez." });
            }
        }

        int? assigneeUserId = null;
        if (dto.AssigneeUserId.HasValue && dto.AssigneeUserId.Value > 0)
        {
            var assignee = await _context.Users.AsNoTracking().FirstOrDefaultAsync(u =>
                u.Id == dto.AssigneeUserId.Value &&
                u.OrganizationId == user.OrganizationId &&
                u.IsActive);
            if (assignee == null)
            {
                return BadRequest(new { message = "Atanacak kullanıcı bu şirkette bulunamadı." });
            }
            assigneeUserId = assignee.Id;
        }

        await using var tx = await _context.Database.BeginTransactionAsync();
        var maxSeq = await _context.WorkItems
            .Where(w => w.OrganizationId == user.OrganizationId && w.TeamId == dto.TeamId && w.Type == dto.Type)
            .Select(w => (int?)w.SequenceNumber)
            .MaxAsync() ?? 0;

        var workItem = new WorkItem
        {
            OrganizationId = user.OrganizationId,
            TeamId = dto.TeamId,
            SequenceNumber = maxSeq + 1,
            SprintId = dto.SprintId,
            ParentId = dto.ParentId,
            Type = dto.Type,
            Title = dto.Title.Trim(),
            Description = dto.Description?.Trim() ?? string.Empty,
            ExternalDependency = dto.ExternalDependency?.Trim(),
            AcceptanceCriteria = dto.AcceptanceCriteria?.Trim(),
            StoryPoints = dto.Type == "UserStory" ? dto.StoryPoints : null,
            EstimatedHours = dto.Type == "UserStory" ? dto.EstimatedHours : null,
            Priority = string.IsNullOrWhiteSpace(dto.Priority) ? "Medium" : dto.Priority,
            Status = string.IsNullOrWhiteSpace(dto.Status) ? "New" : dto.Status,
            AssigneeUserId = assigneeUserId,
            CreatedAt = DateTime.UtcNow
        };

        _context.WorkItems.Add(workItem);
        await _context.SaveChangesAsync();

        var createdDepCount = 0;
        if (dto.Dependencies != null && dto.Dependencies.Count > 0)
        {
            if (user.Role == "Member" && !AuthSecurityService.MapPermissions(user).CanManageDependencies)
                return StatusCode(403, new { message = "Birimler arası bağımlılık ekleme yetkiniz bulunmamaktadır." });

            foreach (var depDto in dto.Dependencies)
            {
                if (depDto.TargetTeamId == dto.TeamId)
                    return BadRequest(new { message = "Bağımlılık aynı ekibe değil farklı bir birime tanımlanmalıdır." });
                if (string.IsNullOrWhiteSpace(depDto.Description))
                    return BadRequest(new { message = "Lütfen ihtiyaç açıklamasını giriniz." });
                var targetExists = await _context.Teams.AnyAsync(t => t.Id == depDto.TargetTeamId && t.OrganizationId == user.OrganizationId);
                if (!targetExists)
                    return NotFound(new { message = "Seçilen hedef birim organizasyonunuzda bulunamadı." });

                _context.WorkItemDependencies.Add(new WorkItemDependency
                {
                    OrganizationId = user.OrganizationId,
                    SourceWorkItemId = workItem.Id,
                    SourceSprintId = dto.SprintId,
                    SourceTeamId = dto.TeamId,
                    TargetTeamId = depDto.TargetTeamId,
                    Description = depDto.Description.Trim(),
                    Status = "Pending",
                    CreatedAt = DateTime.UtcNow
                });
                createdDepCount++;
            }
            await _context.SaveChangesAsync();
        }

        _context.WorkItemActivities.Add(new WorkItemActivity
        {
            WorkItemId = workItem.Id,
            Action = "Created",
            FieldName = "WorkItem",
            OldValue = null,
            NewValue = $"{FormatDisplayCode(workItem)} oluşturuldu ({workItem.Status}, {workItem.Priority})",
            CreatedAt = DateTime.UtcNow
        });
        await _context.SaveChangesAsync();
        await tx.CommitAsync();

        _logger.LogInformation("Yeni iş öğesi eklendi: [{Type}] {Title} (ID: {Id}, Seq: {Seq}, OrgId: {OrgId})",
            workItem.Type, workItem.Title, workItem.Id, workItem.SequenceNumber, user.OrganizationId);

        return StatusCode(201, MapWorkItemResponse(workItem, createdDepCount));
    }

    /// <summary>
    /// PUT /api/workitems/{id}
    /// Mevcut bir iş öğesini günceller (Status, SprintId, Title, Description, AcceptanceCriteria, ExternalDependency, StoryPoints, EstimatedHours).
    /// </summary>
    [HttpPut("workitems/{id:int}")]
    public async Task<ActionResult<WorkItem>> UpdateWorkItem(int id, [FromBody] UpdateWorkItemDto dto)
    {
        if (!ModelState.IsValid)
        {
            return BadRequest(ModelState);
        }

        var user = await GetCurrentUserAsync();
        if (user == null) return Unauthorized();

        var item = await _context.WorkItems.FirstOrDefaultAsync(w => w.Id == id && w.OrganizationId == user.OrganizationId);
        if (item == null)
        {
            return NotFound(new { message = $"ID'si {id} olan iş öğesi bulunamadı." });
        }
        var team = await _context.Teams.AsNoTracking()
            .FirstOrDefaultAsync(t => t.Id == item.TeamId && t.OrganizationId == user.OrganizationId);
        if (team == null || !AuthSecurityService.CanAccessTeam(user, team)) return Forbid();
        if (!AuthSecurityService.CanPerformWorkItemTypeAction(user, item.Type))
        {
            return StatusCode(403, new { message = $"{item.Type} düzenleme yetkiniz bulunmuyor." });
        }
        if (dto.ExternalDependency != null && dto.ExternalDependency.Trim() != (item.ExternalDependency ?? string.Empty)
            && user.Role == "Member" && !AuthSecurityService.MapPermissions(user).CanManageDependencies)
        {
            return StatusCode(403, new { message = "Dış bağımlılık değiştirme yetkiniz bulunmuyor." });
        }

        if (item.SprintId.HasValue)
        {
            var currentSprint = await _context.Sprints.FirstOrDefaultAsync(s =>
                s.Id == item.SprintId.Value && s.OrganizationId == user.OrganizationId);
            var isMovingOut = dto.SprintId != item.SprintId;
            if (currentSprint != null && currentSprint.IsClosed && !isMovingOut)
            {
                return BadRequest(new { message = "Kapatılmış sprintteki iş öğeleri salt-okunurdur. Değişiklik için sprinti yeniden açın veya öğeyi başka sprinte taşıyın." });
            }
        }

        if (dto.Title != null)
        {
            if (string.IsNullOrWhiteSpace(dto.Title))
            {
                return BadRequest(new { message = "Başlık boş olamaz." });
            }
            item.Title = dto.Title.Trim();
        }

        if (dto.Description != null)
        {
            item.Description = dto.Description.Trim();
        }

        var oldStatus = item.Status;
        var oldPriority = string.IsNullOrWhiteSpace(item.Priority) ? "Medium" : item.Priority;
        var oldSprintId = item.SprintId;
        var oldStoryPoints = item.StoryPoints;
        var oldAssigneeUserId = item.AssigneeUserId;

        if (!string.IsNullOrWhiteSpace(dto.Status))
        {
            if (item.Type == "UserStory" && dto.Status == "Closed" && oldStatus != "Closed")
            {
                var unresolvedCount = await _context.WorkItemDependencies.CountAsync(d =>
                    d.OrganizationId == user.OrganizationId &&
                    d.SourceWorkItemId == item.Id &&
                    d.Status != "Resolved");
                if (unresolvedCount > 0)
                {
                    return Conflict(new
                    {
                        message = "Bu kullanıcı hikayesi, ilişkili dış birim bağımlılıkları onaylanıp tamamlanmadığı sürece kapatılamaz."
                    });
                }
            }
            item.Status = dto.Status;
        }

        if (dto.AssigneeUserId.HasValue)
        {
            if (dto.AssigneeUserId.Value <= 0)
            {
                item.AssigneeUserId = null;
            }
            else
            {
                var assignee = await _context.Users.AsNoTracking().FirstOrDefaultAsync(u =>
                    u.Id == dto.AssigneeUserId.Value &&
                    u.OrganizationId == user.OrganizationId &&
                    u.IsActive);
                if (assignee == null)
                {
                    return BadRequest(new { message = "Atanacak kullanıcı bu şirkette bulunamadı." });
                }
                item.AssigneeUserId = assignee.Id;
            }
        }

        if (!string.IsNullOrWhiteSpace(dto.Priority))
        {
            item.Priority = dto.Priority;
        }

        if (dto.SprintId.HasValue && dto.SprintId > 0)
        {
            var targetSprint = await _context.Sprints.FirstOrDefaultAsync(s =>
                s.Id == dto.SprintId.Value &&
                s.OrganizationId == user.OrganizationId &&
                s.TeamId == item.TeamId);
            if (targetSprint == null)
            {
                return BadRequest(new { message = $"Belirtilen Sprint (ID: {dto.SprintId}) bulunamadı." });
            }
            if (targetSprint.IsClosed && dto.SprintId.Value != item.SprintId)
            {
                return BadRequest(new { message = "Kapatılmış bir sprinte iş öğesi taşınamaz." });
            }
            item.SprintId = dto.SprintId.Value;
        }
        else if (dto.SprintId.HasValue && dto.SprintId == 0)
        {
            item.SprintId = null; // Backlog
        }

        if (dto.ParentId.HasValue)
        {
            if (dto.ParentId.Value == item.Id)
            {
                return BadRequest(new { message = "Bir iş öğesi kendisinin üst öğesi olamaz." });
            }
            var parentExists = await _context.WorkItems.AnyAsync(w =>
                w.Id == dto.ParentId.Value &&
                w.OrganizationId == user.OrganizationId &&
                w.TeamId == item.TeamId);
            if (!parentExists)
            {
                return BadRequest(new { message = $"Belirtilen üst öğe (ParentId: {dto.ParentId}) bulunamadı." });
            }
            item.ParentId = dto.ParentId.Value;
        }

        if (dto.ExternalDependency != null)
        {
            item.ExternalDependency = dto.ExternalDependency.Trim();
        }

        if (dto.AcceptanceCriteria != null)
        {
            item.AcceptanceCriteria = dto.AcceptanceCriteria.Trim();
        }

        if (item.Type == "UserStory")
        {
            if (dto.StoryPoints.HasValue)
            {
                item.StoryPoints = dto.StoryPoints.Value;
            }

            if (dto.EstimatedHours.HasValue)
            {
                item.EstimatedHours = dto.EstimatedHours.Value;
            }
        }
        else
        {
            item.StoryPoints = null;
            item.EstimatedHours = null;
        }

        if (oldStatus != item.Status)
        {
            _context.WorkItemActivities.Add(new WorkItemActivity
            {
                WorkItemId = item.Id,
                Action = "Updated",
                FieldName = "Status",
                OldValue = oldStatus,
                NewValue = item.Status,
                CreatedAt = DateTime.UtcNow
            });
        }

        if (oldPriority != item.Priority)
        {
            _context.WorkItemActivities.Add(new WorkItemActivity
            {
                WorkItemId = item.Id,
                Action = "Updated",
                FieldName = "Priority",
                OldValue = oldPriority,
                NewValue = item.Priority,
                CreatedAt = DateTime.UtcNow
            });
        }

        if (oldSprintId != item.SprintId)
        {
            var oldSprintName = oldSprintId.HasValue
                ? (await _context.Sprints.FirstOrDefaultAsync(s => s.Id == oldSprintId.Value && s.OrganizationId == user.OrganizationId))?.Name ?? $"Sprint #{oldSprintId.Value}"
                : "Backlog";
            var newSprintName = item.SprintId.HasValue
                ? (await _context.Sprints.FirstOrDefaultAsync(s => s.Id == item.SprintId.Value && s.OrganizationId == user.OrganizationId))?.Name ?? $"Sprint #{item.SprintId.Value}"
                : "Backlog";

            _context.WorkItemActivities.Add(new WorkItemActivity
            {
                WorkItemId = item.Id,
                Action = "Updated",
                FieldName = "SprintId",
                OldValue = oldSprintName,
                NewValue = newSprintName,
                CreatedAt = DateTime.UtcNow
            });
        }

        if (item.Type == "UserStory" && oldStoryPoints != item.StoryPoints)
        {
            _context.WorkItemActivities.Add(new WorkItemActivity
            {
                WorkItemId = item.Id,
                Action = "Updated",
                FieldName = "StoryPoints",
                OldValue = oldStoryPoints?.ToString() ?? "-",
                NewValue = item.StoryPoints?.ToString() ?? "-",
                CreatedAt = DateTime.UtcNow
            });
        }

        await _context.SaveChangesAsync();

        if (item.Type == "UserStory" && oldStatus != item.Status)
        {
            var points = item.StoryPoints ?? 0;
            var targetUserId = item.AssigneeUserId ?? oldAssigneeUserId ?? user.Id;
            if (points > 0 && targetUserId > 0)
            {
                if (item.Status == "Closed" && oldStatus != "Closed")
                {
                    await ProgressTrackingService.UpdateDailyProgressAsync(_context, user.OrganizationId, targetUserId, points);
                }
                else if (oldStatus == "Closed" && item.Status != "Closed")
                {
                    await ProgressTrackingService.UpdateDailyProgressAsync(_context, user.OrganizationId, targetUserId, -points);
                }
            }
        }

        _logger.LogInformation("İş öğesi güncellendi: [{Type}] {Title} (ID: {Id}, Status: {Status}, Priority: {Priority}, OrgId: {OrgId})",
            item.Type, item.Title, item.Id, item.Status, item.Priority, user.OrganizationId);

        var remainingUnresolved = await _context.WorkItemDependencies.CountAsync(d =>
            d.OrganizationId == user.OrganizationId && d.SourceWorkItemId == item.Id && d.Status != "Resolved");
        await _context.Entry(item).Reference(w => w.AssigneeUser).LoadAsync();

        return Ok(MapWorkItemResponse(item, remainingUnresolved));
    }

    /// <summary>
    /// GET /api/workitems/{id}/comments
    /// </summary>
    [HttpGet("workitems/{id:int}/comments")]
    public async Task<ActionResult<IEnumerable<WorkItemComment>>> GetComments(int id)
    {
        var user = await GetCurrentUserAsync();
        if (user == null) return Unauthorized();

        var item = await _context.WorkItems.AsNoTracking()
            .FirstOrDefaultAsync(w => w.Id == id && w.OrganizationId == user.OrganizationId);
        if (item == null) return NotFound(new { message = $"ID'si {id} olan iş öğesi bulunamadı." });
        var team = await _context.Teams.AsNoTracking()
            .FirstOrDefaultAsync(t => t.Id == item.TeamId && t.OrganizationId == user.OrganizationId);
        if (team == null || !AuthSecurityService.CanAccessTeam(user, team)) return Forbid();

        var comments = await _context.WorkItemComments
            .AsNoTracking()
            .Where(c => c.WorkItemId == id)
            .OrderByDescending(c => c.CreatedAt)
            .ThenByDescending(c => c.Id)
            .ToListAsync();

        return Ok(comments);
    }

    [HttpPost("workitems/{id:int}/comments")]
    public async Task<ActionResult<WorkItemComment>> AddComment(int id, [FromBody] CreateWorkItemCommentDto dto)
    {
        if (!ModelState.IsValid) return BadRequest(ModelState);
        var user = await GetCurrentUserAsync();
        if (user == null) return Unauthorized();

        var item = await _context.WorkItems.AsNoTracking()
            .FirstOrDefaultAsync(w => w.Id == id && w.OrganizationId == user.OrganizationId);
        if (item == null) return NotFound(new { message = $"ID'si {id} olan iş öğesi bulunamadı." });
        var team = await _context.Teams.AsNoTracking()
            .FirstOrDefaultAsync(t => t.Id == item.TeamId && t.OrganizationId == user.OrganizationId);
        if (team == null || !AuthSecurityService.CanAccessTeam(user, team)) return Forbid();

        var comment = new WorkItemComment
        {
            WorkItemId = id,
            AuthorName = string.IsNullOrWhiteSpace(user.FullName) ? user.Username : user.FullName,
            Content = dto.Content.Trim(),
            CreatedAt = DateTime.UtcNow
        };

        _context.WorkItemComments.Add(comment);
        await _context.SaveChangesAsync();

        return StatusCode(201, comment);
    }

    [HttpGet("workitems/{id:int}/activities")]
    public async Task<ActionResult<IEnumerable<WorkItemActivity>>> GetActivities(int id)
    {
        var user = await GetCurrentUserAsync();
        if (user == null) return Unauthorized();

        var item = await _context.WorkItems.AsNoTracking()
            .FirstOrDefaultAsync(w => w.Id == id && w.OrganizationId == user.OrganizationId);
        if (item == null) return NotFound(new { message = $"ID'si {id} olan iş öğesi bulunamadı." });
        var team = await _context.Teams.AsNoTracking()
            .FirstOrDefaultAsync(t => t.Id == item.TeamId && t.OrganizationId == user.OrganizationId);
        if (team == null || !AuthSecurityService.CanAccessTeam(user, team)) return Forbid();

        var activities = await _context.WorkItemActivities
            .AsNoTracking()
            .Where(a => a.WorkItemId == id)
            .OrderByDescending(a => a.CreatedAt)
            .ThenByDescending(a => a.Id)
            .ToListAsync();

        return Ok(activities);
    }

    private static string FormatDisplayCode(WorkItem w)
    {
        var prefix = w.Type == "UserStory" ? "Story" : w.Type;
        var seq = w.SequenceNumber > 0 ? w.SequenceNumber : w.Id;
        return $"{prefix} #{seq}";
    }

    private static object MapWorkItemResponse(WorkItem w, int unresolvedDependencyCount)
    {
        var seq = w.SequenceNumber > 0 ? w.SequenceNumber : w.Id;
        return new
        {
            id = w.Id,
            sequenceNumber = seq,
            displayCode = FormatDisplayCode(w),
            organizationId = w.OrganizationId,
            teamId = w.TeamId,
            sprintId = w.SprintId,
            parentId = w.ParentId,
            type = w.Type,
            title = w.Title,
            description = w.Description,
            externalDependency = w.ExternalDependency,
            acceptanceCriteria = w.AcceptanceCriteria,
            storyPoints = w.StoryPoints,
            estimatedHours = w.EstimatedHours,
            priority = w.Priority,
            status = w.Status,
            assigneeUserId = w.AssigneeUserId,
            assigneeName = w.AssigneeUser != null ? w.AssigneeUser.FullName : null,
            unresolvedDependencyCount,
            createdAt = w.CreatedAt
        };
    }

    private async Task<User?> GetCurrentUserAsync()
    {
        var idClaim = User.FindFirstValue(ClaimTypes.NameIdentifier);
        var orgClaim = User.FindFirstValue("orgId");
        if (!int.TryParse(idClaim, out var userId) || !int.TryParse(orgClaim, out var orgId)) return null;
        return await _context.Users.Include(u => u.Permission)
            .FirstOrDefaultAsync(u => u.Id == userId && u.OrganizationId == orgId && u.IsActive);
    }
}
