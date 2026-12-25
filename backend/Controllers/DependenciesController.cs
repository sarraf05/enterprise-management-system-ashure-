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
public class DependenciesController : ControllerBase
{
    private readonly AppDbContext _context;

    public DependenciesController(AppDbContext context)
    {
        _context = context;
    }

    [HttpPost("workitems/{id:int}/dependencies")]
    public async Task<ActionResult<object>> CreateDependency(int id, [FromBody] CreateDependencyDto dto)
    {
        if (!ModelState.IsValid) return BadRequest(ModelState);
        var user = await GetCurrentUserAsync();
        if (user == null) return Unauthorized();

        var workItem = await _context.WorkItems.FirstOrDefaultAsync(w => w.Id == id && w.OrganizationId == user.OrganizationId);
        if (workItem == null) return NotFound(new { message = $"ID'si {id} olan iş öğesi bulunamadı." });

        var sourceTeam = await _context.Teams.AsNoTracking()
            .FirstOrDefaultAsync(t => t.Id == workItem.TeamId && t.OrganizationId == user.OrganizationId);
        if (sourceTeam == null || !AuthSecurityService.CanAccessTeam(user, sourceTeam)) return Forbid();

        var perms = AuthSecurityService.MapPermissions(user);
        if (user.Role != "Patron" && user.Role != "Leader" && !perms.CanManageDependencies)
        {
            return StatusCode(403, new { message = "Dış bağımlılık oluşturma yetkiniz bulunmuyor." });
        }

        if (dto.TargetTeamId == workItem.TeamId)
        {
            return BadRequest(new { message = "Bağımlılık aynı ekibe oluşturulamaz. Farklı bir hedef ekip seçin." });
        }

        var targetTeam = await _context.Teams.AsNoTracking()
            .FirstOrDefaultAsync(t => t.Id == dto.TargetTeamId && t.OrganizationId == user.OrganizationId);
        if (targetTeam == null)
        {
            return NotFound(new { message = "Seçilen hedef ekip bu şirkette bulunamadı." });
        }

        var dep = new WorkItemDependency
        {
            OrganizationId = user.OrganizationId,
            SourceWorkItemId = workItem.Id,
            SourceTeamId = workItem.TeamId,
            TargetTeamId = targetTeam.Id,
            Description = dto.Description.Trim(),
            Status = "Pending",
            CreatedAt = DateTime.UtcNow
        };

        _context.WorkItemDependencies.Add(dep);
        await _context.SaveChangesAsync();

        var targetLeaders = await _context.Users.AsNoTracking()
            .Where(u => u.OrganizationId == user.OrganizationId && u.TeamId == targetTeam.Id && u.Role == "Leader" && u.IsActive)
            .ToListAsync();

        foreach (var leader in targetLeaders)
        {
            await ProgressTrackingService.CreateNotificationAsync(
                _context,
                user.OrganizationId,
                leader.Id,
                "DependencyCreated",
                "Yeni Ekip Bağımlılığı",
                $"{sourceTeam.Name}, '#{workItem.Id} {workItem.Title}' için ekibinizden destek bekliyor.",
                workItem.Id);
        }

        var sourceWorkItemUnresolvedCount = await _context.WorkItemDependencies.CountAsync(d =>
            d.OrganizationId == user.OrganizationId && d.SourceWorkItemId == workItem.Id && d.Status != "Resolved");

        var displayPrefix = workItem.Type == "UserStory" ? "Story" : workItem.Type;
        var seqNum = workItem.SequenceNumber > 0 ? workItem.SequenceNumber : workItem.Id;

        return StatusCode(201, new
        {
            id = dep.Id,
            sourceWorkItemId = dep.SourceWorkItemId,
            sourceWorkItemSequenceNumber = seqNum,
            sourceWorkItemDisplayCode = $"{displayPrefix} #{seqNum}",
            sourceWorkItemTitle = workItem.Title,
            sourceWorkItemType = workItem.Type,
            sourceWorkItemStatus = workItem.Status,
            sourceSprintId = dep.SourceSprintId,
            sourceTeamId = dep.SourceTeamId,
            sourceTeamName = sourceTeam.Name,
            sourceTeamColor = sourceTeam.IconColor,
            targetTeamId = dep.TargetTeamId,
            targetTeamName = targetTeam.Name,
            targetTeamColor = targetTeam.IconColor,
            description = dep.Description,
            status = dep.Status,
            resolvedByUserId = dep.ResolvedByUserId,
            resolvedByName = (string?)null,
            resolvedAt = dep.ResolvedAt,
            createdAt = dep.CreatedAt,
            sourceWorkItemUnresolvedCount
        });
    }

    [HttpPatch("dependencies/{id:int}/status")]
    public async Task<ActionResult<object>> UpdateDependencyStatus(int id, [FromBody] UpdateDependencyStatusDto dto)
    {
        if (!ModelState.IsValid) return BadRequest(ModelState);
        var user = await GetCurrentUserAsync();
        if (user == null) return Unauthorized();

        var dep = await _context.WorkItemDependencies
            .Include(d => d.SourceWorkItem)
            .Include(d => d.SourceTeam)
            .Include(d => d.TargetTeam)
            .FirstOrDefaultAsync(d => d.Id == id && d.OrganizationId == user.OrganizationId);

        if (dep == null) return NotFound(new { message = "Bağımlılık kaydı bulunamadı." });

        var perms = AuthSecurityService.MapPermissions(user);
        var isPatron = user.Role == "Patron";
        var isTargetTeamAuthorized = user.TeamId.HasValue && user.TeamId.Value == dep.TargetTeamId &&
            (user.Role == "Leader" || perms.CanManageDependencies);

        if (!isPatron && !isTargetTeamAuthorized)
        {
            return StatusCode(403, new { message = "Bu bağımlılığı güncelleme yetkiniz bulunmamaktadır. İşlem yalnızca hedef birim yetkilisi veya organizasyon yöneticisi tarafından gerçekleştirilebilir." });
        }

        dep.Status = dto.Status;
        if (dto.Status == "Resolved")
        {
            dep.ResolvedByUserId = user.Id;
            dep.ResolvedAt = DateTime.UtcNow;
        }
        else
        {
            dep.ResolvedByUserId = null;
            dep.ResolvedAt = null;
        }

        await _context.SaveChangesAsync();

        var sourceWorkItemUnresolvedCount = dep.SourceWorkItemId.HasValue
            ? await _context.WorkItemDependencies.CountAsync(d =>
                d.OrganizationId == user.OrganizationId && d.SourceWorkItemId == dep.SourceWorkItemId.Value && d.Status != "Resolved")
            : 0;

        if (dto.Status == "Resolved" && dep.SourceWorkItem != null)
        {
            var notifyUsers = await _context.Users.AsNoTracking()
                .Where(u => u.OrganizationId == user.OrganizationId && u.IsActive &&
                    ((u.TeamId == dep.SourceTeamId && u.Role == "Leader") ||
                     (dep.SourceWorkItem.AssigneeUserId.HasValue && u.Id == dep.SourceWorkItem.AssigneeUserId.Value)))
                .Select(u => u.Id)
                .Distinct()
                .ToListAsync();

            var srcPrefix = dep.SourceWorkItem.Type == "UserStory" ? "Story" : dep.SourceWorkItem.Type;
            var srcSeq = dep.SourceWorkItem.SequenceNumber > 0 ? dep.SourceWorkItem.SequenceNumber : dep.SourceWorkItem.Id;

            foreach (var targetUserId in notifyUsers)
            {
                await ProgressTrackingService.CreateNotificationAsync(
                    _context,
                    user.OrganizationId,
                    targetUserId,
                    "DependencyResolved",
                    "Dış Bağımlılık Tamamlandı",
                    $"{dep.TargetTeam?.Name}, '{srcPrefix} #{srcSeq} ({dep.SourceWorkItem.Title})' için bağımlılığı tamamladı.",
                    dep.SourceWorkItem.Id);
            }
        }

        var updatedSrcSeq = dep.SourceWorkItem != null
            ? (int?)(dep.SourceWorkItem.SequenceNumber > 0 ? dep.SourceWorkItem.SequenceNumber : dep.SourceWorkItem.Id)
            : null;
        var updatedSrcPrefix = dep.SourceWorkItem != null
            ? (dep.SourceWorkItem.Type == "UserStory" ? "Story" : dep.SourceWorkItem.Type)
            : null;

        return Ok(new
        {
            id = dep.Id,
            sourceWorkItemId = dep.SourceWorkItemId,
            sourceWorkItemSequenceNumber = updatedSrcSeq,
            sourceWorkItemDisplayCode = updatedSrcSeq.HasValue ? $"{updatedSrcPrefix} #{updatedSrcSeq.Value}" : null,
            sourceWorkItemTitle = dep.SourceWorkItem?.Title ?? string.Empty,
            sourceWorkItemType = dep.SourceWorkItem?.Type,
            sourceWorkItemStatus = dep.SourceWorkItem?.Status,
            sourceSprintId = dep.SourceSprintId,
            sourceTeamId = dep.SourceTeamId,
            sourceTeamName = dep.SourceTeam?.Name ?? string.Empty,
            sourceTeamColor = dep.SourceTeam?.IconColor ?? "#0078D4",
            targetTeamId = dep.TargetTeamId,
            targetTeamName = dep.TargetTeam?.Name ?? string.Empty,
            targetTeamColor = dep.TargetTeam?.IconColor ?? "#0078D4",
            description = dep.Description,
            status = dep.Status,
            resolvedByUserId = dep.ResolvedByUserId,
            resolvedByName = dep.ResolvedByUserId.HasValue ? user.FullName : null,
            resolvedAt = dep.ResolvedAt,
            createdAt = dep.CreatedAt,
            sourceWorkItemUnresolvedCount
        });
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
