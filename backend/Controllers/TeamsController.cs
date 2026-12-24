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
[Route("api/[controller]")]
[Authorize]
public class TeamsController : ControllerBase
{
    private readonly AppDbContext _context;

    public TeamsController(AppDbContext context)
    {
        _context = context;
    }

    [HttpGet]
    public async Task<ActionResult<IEnumerable<Team>>> GetTeams()
    {
        var user = await GetCurrentUserAsync();
        if (user == null) return Unauthorized();

        var query = _context.Teams.AsNoTracking().Where(t => t.OrganizationId == user.OrganizationId);
        if (user.Role != "Patron")
        {
            query = query.Where(t => user.TeamId.HasValue && t.Id == user.TeamId.Value);
        }

        return Ok(await query.OrderBy(t => t.CreatedAt).ThenBy(t => t.Id).ToListAsync());
    }

    [HttpGet("{id:int}")]
    public async Task<ActionResult<Team>> GetTeam(int id)
    {
        var user = await GetCurrentUserAsync();
        if (user == null) return Unauthorized();

        var team = await _context.Teams.FirstOrDefaultAsync(t => t.Id == id && t.OrganizationId == user.OrganizationId);
        if (team == null) return NotFound(new { message = $"ID'si {id} olan ekip bulunamadı." });
        if (!AuthSecurityService.CanAccessTeam(user, team)) return Forbid();
        return Ok(team);
    }

    [HttpPost]
    [Authorize(Roles = "Patron")]
    public async Task<ActionResult<Team>> CreateTeam([FromBody] CreateTeamDto dto)
    {
        if (!ModelState.IsValid) return BadRequest(ModelState);
        var user = await GetCurrentUserAsync();
        if (user == null) return Unauthorized();

        var team = new Team
        {
            OrganizationId = user.OrganizationId,
            Name = dto.Name.Trim(),
            Description = dto.Description?.Trim() ?? string.Empty,
            IconColor = string.IsNullOrWhiteSpace(dto.IconColor) ? "#0078D4" : dto.IconColor.Trim(),
            CreatedAt = DateTime.UtcNow
        };

        _context.Teams.Add(team);
        await _context.SaveChangesAsync();
        return CreatedAtAction(nameof(GetTeam), new { id = team.Id }, team);
    }

    [HttpPut("{id:int}")]
    [Authorize(Roles = "Patron")]
    public async Task<ActionResult<Team>> UpdateTeam(int id, [FromBody] UpdateTeamDto dto)
    {
        if (!ModelState.IsValid) return BadRequest(ModelState);
        var user = await GetCurrentUserAsync();
        if (user == null) return Unauthorized();

        var team = await _context.Teams.FirstOrDefaultAsync(t => t.Id == id && t.OrganizationId == user.OrganizationId);
        if (team == null) return NotFound(new { message = $"ID'si {id} olan ekip bulunamadı." });

        if (dto.Name != null)
        {
            if (string.IsNullOrWhiteSpace(dto.Name)) return BadRequest(new { message = "Ekip adı boş olamaz." });
            team.Name = dto.Name.Trim();
        }
        if (dto.Description != null) team.Description = dto.Description.Trim();
        if (!string.IsNullOrWhiteSpace(dto.IconColor)) team.IconColor = dto.IconColor.Trim();

        await _context.SaveChangesAsync();
        return Ok(team);
    }

    [HttpGet("directory")]
    public async Task<ActionResult<IEnumerable<object>>> GetDirectory()
    {
        var user = await GetCurrentUserAsync();
        if (user == null) return Unauthorized();

        var teams = await _context.Teams.AsNoTracking()
            .Where(t => t.OrganizationId == user.OrganizationId)
            .OrderBy(t => t.CreatedAt).ThenBy(t => t.Id)
            .Select(t => new { id = t.Id, name = t.Name, iconColor = t.IconColor })
            .ToListAsync();

        return Ok(teams);
    }

    [HttpGet("{teamId:int}/members")]
    public async Task<ActionResult<IEnumerable<object>>> GetTeamMembers(int teamId)
    {
        var user = await GetCurrentUserAsync();
        if (user == null) return Unauthorized();

        var team = await _context.Teams.AsNoTracking()
            .FirstOrDefaultAsync(t => t.Id == teamId && t.OrganizationId == user.OrganizationId);
        if (team == null) return NotFound(new { message = $"ID'si {teamId} olan ekip bulunamadı." });
        if (!AuthSecurityService.CanAccessTeam(user, team)) return Forbid();

        var members = await _context.Users.AsNoTracking()
            .Include(u => u.Permission)
            .Where(u => u.OrganizationId == user.OrganizationId && u.TeamId == teamId && u.IsActive)
            .OrderBy(u => u.Role == "Leader" ? 0 : 1)
            .ThenBy(u => u.FullName)
            .ToListAsync();

        var activeSprintIds = await _context.Sprints.AsNoTracking()
            .Where(s => s.OrganizationId == user.OrganizationId && s.TeamId == teamId && s.IsActive && !s.IsClosed)
            .Select(s => s.Id)
            .ToListAsync();

        var stories = await _context.WorkItems.AsNoTracking()
            .Where(w => w.OrganizationId == user.OrganizationId && w.TeamId == teamId && w.Type == "UserStory")
            .ToListAsync();

        var unresolvedCounts = await _context.WorkItemDependencies.AsNoTracking()
            .Where(d => d.OrganizationId == user.OrganizationId && d.SourceTeamId == teamId && d.Status != "Resolved")
            .GroupBy(d => d.SourceWorkItemId)
            .Select(g => new { WorkItemId = g.Key, Count = g.Count() })
            .ToDictionaryAsync(x => x.WorkItemId, x => x.Count);

        var todayStr = ProgressTrackingService.ToIsoDate(DateTime.UtcNow);
        var memberIds = members.Select(m => m.Id).ToList();
        var todayLogs = await _context.DailyProgressLogs.AsNoTracking()
            .Where(l => l.OrganizationId == user.OrganizationId && memberIds.Contains(l.UserId) && l.Date == todayStr)
            .ToDictionaryAsync(l => l.UserId, l => l.CompletedPoints);

        var result = new List<object>();
        foreach (var member in members)
        {
            var dailyLimitStatus = await ProgressTrackingService.EvaluateLowProgressForUserAsync(_context, member);
            var memberStories = stories.Where(s => s.AssigneeUserId == member.Id).ToList();
            var activeStories = memberStories.Where(s => s.Status != "Closed").ToList();
            var completedStories = memberStories.Where(s => s.Status == "Closed").ToList();
            var activeSprintPoints = memberStories
                .Where(s => s.SprintId.HasValue && activeSprintIds.Contains(s.SprintId.Value))
                .Sum(s => s.StoryPoints ?? 0);

            result.Add(new
            {
                id = member.Id,
                fullName = member.FullName,
                username = member.Username,
                role = member.Role,
                dailyLimit = member.DailyLimit > 0 ? member.DailyLimit : ProgressTrackingService.DefaultDailyPointLimit,
                completedTodayPoints = todayLogs.TryGetValue(member.Id, out var pts) ? pts : 0,
                dailyStatus = dailyLimitStatus,
                hasLowProgressWarning = dailyLimitStatus == "Uyarı",
                activeStoryCount = activeStories.Count,
                completedStoryCount = completedStories.Count,
                activeSprintPoints,
                openStories = activeStories.Select(s => new
                {
                    id = s.Id,
                    title = s.Title,
                    status = s.Status,
                    priority = s.Priority,
                    storyPoints = s.StoryPoints ?? 0,
                    sprintId = s.SprintId,
                    unresolvedDependencyCount = unresolvedCounts.TryGetValue(s.Id, out var cnt) ? cnt : 0
                }).ToList()
            });
        }

        var activeSprint = await _context.Sprints.AsNoTracking()
            .Where(s => s.OrganizationId == user.OrganizationId && s.TeamId == teamId && !s.IsClosed)
            .OrderByDescending(s => s.IsActive)
            .ThenByDescending(s => s.StartDate)
            .FirstOrDefaultAsync();

        var unassignedOpenStoriesCount = stories.Count(s => !s.AssigneeUserId.HasValue && s.Status != "Closed");

        return Ok(new
        {
            teamId,
            dailyDate = todayStr,
            activeSprintName = activeSprint?.Name,
            members = result,
            unassignedOpenStoriesCount
        });
    }

    [HttpGet("{teamId:int}/dependencies")]
    public async Task<ActionResult<object>> GetTeamDependencies(int teamId)
    {
        var user = await GetCurrentUserAsync();
        if (user == null) return Unauthorized();

        var team = await _context.Teams.AsNoTracking()
            .FirstOrDefaultAsync(t => t.Id == teamId && t.OrganizationId == user.OrganizationId);
        if (team == null) return NotFound(new { message = $"ID'si {teamId} olan ekip bulunamadı." });
        if (!AuthSecurityService.CanAccessTeam(user, team)) return Forbid();

        var deps = await _context.WorkItemDependencies.AsNoTracking()
            .Include(d => d.SourceWorkItem)
            .Include(d => d.SourceTeam)
            .Include(d => d.TargetTeam)
            .Include(d => d.ResolvedByUser)
            .Where(d => d.OrganizationId == user.OrganizationId && (d.SourceTeamId == teamId || d.TargetTeamId == teamId))
            .OrderByDescending(d => d.CreatedAt)
            .ThenByDescending(d => d.Id)
            .Select(d => new
            {
                id = d.Id,
                sourceWorkItemId = d.SourceWorkItemId,
                sourceWorkItemTitle = d.SourceWorkItem != null ? d.SourceWorkItem.Title : string.Empty,
                sourceWorkItemType = d.SourceWorkItem != null ? d.SourceWorkItem.Type : "UserStory",
                sourceWorkItemStatus = d.SourceWorkItem != null ? d.SourceWorkItem.Status : "New",
                sourceTeamId = d.SourceTeamId,
                sourceTeamName = d.SourceTeam != null ? d.SourceTeam.Name : string.Empty,
                sourceTeamColor = d.SourceTeam != null ? d.SourceTeam.IconColor : "#0078D4",
                targetTeamId = d.TargetTeamId,
                targetTeamName = d.TargetTeam != null ? d.TargetTeam.Name : string.Empty,
                targetTeamColor = d.TargetTeam != null ? d.TargetTeam.IconColor : "#0078D4",
                description = d.Description,
                status = d.Status,
                resolvedByUserId = d.ResolvedByUserId,
                resolvedByName = d.ResolvedByUser != null ? d.ResolvedByUser.FullName : null,
                resolvedAt = d.ResolvedAt,
                createdAt = d.CreatedAt
            })
            .ToListAsync();

        return Ok(new
        {
            incoming = deps.Where(d => d.targetTeamId == teamId).ToList(),
            outgoing = deps.Where(d => d.sourceTeamId == teamId).ToList()
        });
    }

    private async Task<User?> GetCurrentUserAsync()
    {
        var idClaim = User.FindFirstValue(ClaimTypes.NameIdentifier);
        var orgClaim = User.FindFirstValue("orgId");
        if (!int.TryParse(idClaim, out var userId) || !int.TryParse(orgClaim, out var orgId)) return null;
        return await _context.Users.Include(u => u.Permission).FirstOrDefaultAsync(u => u.Id == userId && u.OrganizationId == orgId && u.IsActive);
    }
}
