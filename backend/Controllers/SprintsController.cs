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
public class SprintsController : ControllerBase
{
    private readonly AppDbContext _context;

    public SprintsController(AppDbContext context)
    {
        _context = context;
    }

    [HttpGet("teams/{teamId:int}/sprints")]
    public async Task<ActionResult<IEnumerable<Sprint>>> GetTeamSprints(int teamId)
    {
        var user = await GetCurrentUserAsync();
        if (user == null) return Unauthorized();

        var team = await _context.Teams.AsNoTracking().FirstOrDefaultAsync(t => t.Id == teamId && t.OrganizationId == user.OrganizationId);
        if (team == null) return NotFound();
        if (!AuthSecurityService.CanAccessTeam(user, team)) return Forbid();

        var sprints = await _context.Sprints
            .AsNoTracking()
            .Where(s => s.TeamId == teamId && s.OrganizationId == user.OrganizationId)
            .OrderBy(s => s.IsClosed)
            .ThenByDescending(s => s.IsActive)
            .ThenByDescending(s => s.StartDate)
            .ToListAsync();

        return Ok(sprints);
    }

    [HttpPost("sprints")]
    public async Task<ActionResult<Sprint>> CreateSprint([FromBody] CreateSprintDto dto)
    {
        if (!ModelState.IsValid) return BadRequest(ModelState);
        var user = await GetCurrentUserAsync();
        if (user == null) return Unauthorized();

        var team = await _context.Teams.AsNoTracking().FirstOrDefaultAsync(t => t.Id == dto.TeamId && t.OrganizationId == user.OrganizationId);
        if (team == null) return NotFound(new { message = $"ID'si {dto.TeamId} olan ekip bulunamadı." });
        if (!AuthSecurityService.CanAccessTeam(user, team)) return Forbid();
        if (user.Role == "Member" && !AuthSecurityService.MapPermissions(user).CanCreateSprint)
        {
            return StatusCode(403, new { message = "Sprint oluşturma yetkiniz bulunmuyor." });
        }

        await using var tx = await _context.Database.BeginTransactionAsync();
        var startDate = dto.StartDate ?? DateTime.UtcNow;
        var sprint = new Sprint
        {
            OrganizationId = user.OrganizationId,
            TeamId = dto.TeamId,
            Name = dto.Name.Trim(),
            StartDate = startDate,
            EndDate = dto.EndDate ?? startDate.AddDays(14),
            IsActive = dto.IsActive,
            IsClosed = false,
            ClosedAt = null
        };

        _context.Sprints.Add(sprint);
        await _context.SaveChangesAsync();

        if (dto.Dependencies != null && dto.Dependencies.Count > 0)
        {
            if (user.Role == "Member" && !AuthSecurityService.MapPermissions(user).CanManageDependencies)
            {
                return StatusCode(403, new { message = "Birimler arası bağımlılık ekleme yetkiniz bulunmamaktadır." });
            }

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
                    SourceWorkItemId = depDto.SourceWorkItemId,
                    SourceSprintId = sprint.Id,
                    SourceTeamId = dto.TeamId,
                    TargetTeamId = depDto.TargetTeamId,
                    Description = depDto.Description.Trim(),
                    Status = "Pending",
                    CreatedAt = DateTime.UtcNow
                });
            }
            await _context.SaveChangesAsync();
        }

        await tx.CommitAsync();
        return StatusCode(201, sprint);
    }

    [HttpPost("sprints/{id:int}/close")]
    public async Task<ActionResult> CloseSprint(int id, [FromBody] CloseSprintDto dto)
    {
        var user = await GetCurrentUserAsync();
        if (user == null) return Unauthorized();

        var sprint = await _context.Sprints.FirstOrDefaultAsync(s => s.Id == id && s.OrganizationId == user.OrganizationId);
        if (sprint == null) return NotFound(new { message = $"ID'si {id} olan sprint bulunamadı." });
        var team = await _context.Teams.AsNoTracking().FirstOrDefaultAsync(t => t.Id == sprint.TeamId && t.OrganizationId == user.OrganizationId);
        if (team == null || !AuthSecurityService.CanAccessTeam(user, team)) return Forbid();
        if (user.Role == "Member" && !AuthSecurityService.MapPermissions(user).CanCreateSprint)
        {
            return StatusCode(403, new { message = "Sprint kapatma yetkiniz bulunmuyor." });
        }
        if (sprint.IsClosed) return BadRequest(new { message = "Bu sprint zaten kapatılmış." });

        int? targetSprintId = null;
        if (dto?.TargetSprintId.HasValue == true && dto.TargetSprintId.Value > 0)
        {
            var target = await _context.Sprints.FirstOrDefaultAsync(s => s.Id == dto.TargetSprintId.Value && s.OrganizationId == user.OrganizationId);
            if (target == null || target.Id == id || target.TeamId != sprint.TeamId || target.IsClosed)
            {
                return BadRequest(new { message = "Hedef sprint aynı ekibe ait açık bir sprint olmalıdır." });
            }
            targetSprintId = target.Id;
        }

        var openItems = await _context.WorkItems
            .Where(w => w.SprintId == id && w.OrganizationId == user.OrganizationId && w.Status != "Closed")
            .ToListAsync();
        foreach (var item in openItems) item.SprintId = targetSprintId;

        sprint.IsClosed = true;
        sprint.IsActive = false;
        sprint.ClosedAt = DateTime.UtcNow;
        await _context.SaveChangesAsync();

        return Ok(new { sprint, movedCount = openItems.Count, targetSprintId });
    }

    [HttpPost("sprints/{id:int}/reopen")]
    public async Task<ActionResult<Sprint>> ReopenSprint(int id)
    {
        var user = await GetCurrentUserAsync();
        if (user == null) return Unauthorized();

        var sprint = await _context.Sprints.FirstOrDefaultAsync(s => s.Id == id && s.OrganizationId == user.OrganizationId);
        if (sprint == null) return NotFound(new { message = $"ID'si {id} olan sprint bulunamadı." });
        var team = await _context.Teams.AsNoTracking().FirstOrDefaultAsync(t => t.Id == sprint.TeamId && t.OrganizationId == user.OrganizationId);
        if (team == null || !AuthSecurityService.CanAccessTeam(user, team)) return Forbid();
        if (user.Role == "Member" && !AuthSecurityService.MapPermissions(user).CanCreateSprint)
        {
            return StatusCode(403, new { message = "Sprint yeniden açma yetkiniz bulunmuyor." });
        }
        if (!sprint.IsClosed) return BadRequest(new { message = "Bu sprint zaten açık durumda." });

        sprint.IsClosed = false;
        sprint.IsActive = true;
        sprint.ClosedAt = null;
        await _context.SaveChangesAsync();
        return Ok(sprint);
    }

    private async Task<User?> GetCurrentUserAsync()
    {
        var idClaim = User.FindFirstValue(ClaimTypes.NameIdentifier);
        var orgClaim = User.FindFirstValue("orgId");
        if (!int.TryParse(idClaim, out var userId) || !int.TryParse(orgClaim, out var orgId)) return null;
        return await _context.Users.Include(u => u.Permission).FirstOrDefaultAsync(u => u.Id == userId && u.OrganizationId == orgId && u.IsActive);
    }
}
