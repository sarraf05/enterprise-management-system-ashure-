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
            .Where(d => d.OrganizationId == user.OrganizationId && d.SourceTeamId == teamId && d.SourceWorkItemId.HasValue && d.Status != "Resolved")
            .GroupBy(d => d.SourceWorkItemId!.Value)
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
            var periodStories = activeSprintIds.Count > 0
                ? memberStories.Where(s => s.SprintId.HasValue && activeSprintIds.Contains(s.SprintId.Value)).ToList()
                : memberStories;
            var assignedPoints = periodStories.Sum(s => Math.Max(0, s.StoryPoints ?? 0));
            var completedPoints = periodStories
                .Where(s => s.Status == "Closed" && (!unresolvedCounts.TryGetValue(s.Id, out var ucnt) || ucnt == 0))
                .Sum(s => Math.Max(0, s.StoryPoints ?? 0));
            int? completionPercent = assignedPoints > 0
                ? Math.Min(100, (int)Math.Round((double)completedPoints / assignedPoints * 100))
                : null;
            var configuredLimit = member.DailyLimit > 0 ? member.DailyLimit : ProgressTrackingService.DefaultDailyPointLimit;
            var effectiveDailyLimit = assignedPoints > 0 ? Math.Min(configuredLimit, assignedPoints) : 0;

            result.Add(new
            {
                id = member.Id,
                fullName = member.FullName,
                username = member.Username,
                role = member.Role,
                dailyLimit = configuredLimit,
                effectiveDailyLimit,
                assignedPoints,
                completedPoints,
                completionPercent,
                completedTodayPoints = todayLogs.TryGetValue(member.Id, out var pts) ? pts : 0,
                dailyStatus = dailyLimitStatus,
                hasLowProgressWarning = dailyLimitStatus == "Uyarı",
                activeStoryCount = activeStories.Count,
                completedStoryCount = completedStories.Count,
                activeSprintPoints = assignedPoints,
                openStories = activeStories.Select(s => new
                {
                    id = s.Id,
                    sequenceNumber = s.SequenceNumber > 0 ? s.SequenceNumber : s.Id,
                    displayCode = $"Story #{(s.SequenceNumber > 0 ? s.SequenceNumber : s.Id)}",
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

    [HttpGet("{teamId:int}/transparency-summary")]
    public async Task<ActionResult<object>> GetTeamTransparencySummary(
        int teamId,
        [FromQuery] string range = "sprint",
        [FromQuery] string? period = null,
        CancellationToken cancellationToken = default)
    {
        var user = await GetCurrentUserAsync();
        if (user == null) return Unauthorized();

        var team = await _context.Teams.AsNoTracking()
            .FirstOrDefaultAsync(t => t.Id == teamId && t.OrganizationId == user.OrganizationId, cancellationToken);
        if (team == null) return NotFound(new { message = $"ID'si {teamId} olan ekip bulunamadı." });

        var canAccessTeam = AuthSecurityService.CanAccessTeam(user, team);
        var isOwnTeam = user.TeamId.HasValue && user.TeamId.Value == teamId;
        var rawRange = (period ?? range ?? "sprint").Trim().ToLowerInvariant();
        var normalizedRange = rawRange == "14d"
            ? "14d"
            : rawRange == "7d"
                ? "7d"
                : "sprint";
        var trendDaysCount = normalizedRange == "14d" ? 14 : 7;

        var memberRows = await _context.Users.AsNoTracking()
            .Where(u => u.OrganizationId == user.OrganizationId && u.TeamId == teamId && u.IsActive)
            .OrderBy(u => u.Role == "Leader" ? 0 : 1)
            .ThenBy(u => u.FullName)
            .ToListAsync(cancellationToken);

        var activeSprint = await _context.Sprints.AsNoTracking()
            .Where(s => s.OrganizationId == user.OrganizationId && s.TeamId == teamId && !s.IsClosed)
            .OrderByDescending(s => s.IsActive)
            .ThenByDescending(s => s.StartDate)
            .FirstOrDefaultAsync(cancellationToken);

        var stories = await _context.WorkItems.AsNoTracking()
            .Where(w => w.OrganizationId == user.OrganizationId && w.TeamId == teamId && w.Type == "UserStory")
            .OrderByDescending(w => w.Id)
            .ToListAsync(cancellationToken);

        var unresolvedCounts = await _context.WorkItemDependencies.AsNoTracking()
            .Where(d => d.OrganizationId == user.OrganizationId && d.SourceTeamId == teamId && d.SourceWorkItemId.HasValue && d.Status != "Resolved")
            .GroupBy(d => d.SourceWorkItemId!.Value)
            .Select(g => new { WorkItemId = g.Key, Count = g.Count() })
            .ToDictionaryAsync(x => x.WorkItemId, x => x.Count, cancellationToken);

        var scopedStories = normalizedRange == "sprint" && activeSprint != null
            ? stories.Where(s => s.SprintId == activeSprint.Id).ToList()
            : stories;

        var statusBreakdown = new Dictionary<string, int>
        {
            ["New"] = 0,
            ["Undone"] = 0,
            ["Testing"] = 0,
            ["Blocked"] = 0,
            ["Closed"] = 0
        };
        foreach (var s in scopedStories)
        {
            if (statusBreakdown.ContainsKey(s.Status))
            {
                statusBreakdown[s.Status] += 1;
            }
        }

        var todayStr = ProgressTrackingService.ToIsoDate(DateTime.UtcNow);
        var memberIds = memberRows.Select(m => m.Id).ToList();
        var todayLogs = await _context.DailyProgressLogs.AsNoTracking()
            .Where(l => l.OrganizationId == user.OrganizationId && memberIds.Contains(l.UserId) && l.Date == todayStr)
            .ToDictionaryAsync(l => l.UserId, l => l.CompletedPoints, cancellationToken);

        var warningWorkdays = ProgressTrackingService.GetLastNWorkdays(3);
        var oldestWarningDay = DateTime.Parse(warningWorkdays.Last()).Date;
        var recentWarningLogs = !canAccessTeam && memberIds.Count > 0
            ? await _context.DailyProgressLogs.AsNoTracking()
                .Where(l => l.OrganizationId == user.OrganizationId && memberIds.Contains(l.UserId) && warningWorkdays.Contains(l.Date))
                .ToListAsync(cancellationToken)
            : new List<DailyProgressLog>();
        var warningLogMap = recentWarningLogs
            .GroupBy(l => (l.UserId, l.Date))
            .ToDictionary(g => g.Key, g => g.First());

        var totalAssignedPoints = 0;
        var totalCompletedPoints = 0;
        var onTrackMembersCount = 0;
        var attentionMembersCount = 0;
        var noWorkMembersCount = 0;
        var teamDailyTargetPoints = 0;

        var memberDtos = new List<object>();
        foreach (var member in memberRows)
        {
            var dailyLimitStatus = canAccessTeam
                ? await ProgressTrackingService.EvaluateLowProgressForUserAsync(_context, member)
                : string.Empty;
            var periodStories = scopedStories.Where(s => s.AssigneeUserId == member.Id).ToList();
            var userAllStories = stories.Where(s => s.AssigneeUserId == member.Id).ToList();
            var openStories = periodStories.Where(s => s.Status != "Closed").ToList();
            var completedStories = periodStories.Where(s => s.Status == "Closed").ToList();

            var assignedPoints = periodStories.Sum(s => Math.Max(0, s.StoryPoints ?? 0));
            var completedPoints = periodStories
                .Where(s => s.Status == "Closed" && (!unresolvedCounts.TryGetValue(s.Id, out var ucnt) || ucnt == 0))
                .Sum(s => Math.Max(0, s.StoryPoints ?? 0));
            int? completionRate = assignedPoints > 0
                ? Math.Min(100, (int)Math.Round((double)completedPoints / assignedPoints * 100))
                : null;
            var blockedDependenciesCount = periodStories.Sum(s => unresolvedCounts.TryGetValue(s.Id, out var cnt) ? cnt : 0);

            var configuredLimit = member.DailyLimit > 0 ? member.DailyLimit : ProgressTrackingService.DefaultDailyPointLimit;
            var effectiveLimit = assignedPoints > 0 ? Math.Min(configuredLimit, assignedPoints) : 0;
            var todayPoints = todayLogs.TryGetValue(member.Id, out var pts) ? pts : 0;

            if (!canAccessTeam && assignedPoints > 0 && completedPoints < assignedPoints && member.Role != "Patron")
            {
                var hasAllThree = warningWorkdays.All(d => warningLogMap.ContainsKey((member.Id, d)));
                var existedFull = member.CreatedAt.Date <= oldestWarningDay;
                var allBelow = warningWorkdays.All(d =>
                    warningLogMap.TryGetValue((member.Id, d), out var entry)
                        ? entry.CompletedPoints < Math.Min(entry.DailyLimit > 0 ? entry.DailyLimit : configuredLimit, assignedPoints)
                        : existedFull);
                if ((hasAllThree || existedFull) && allBelow)
                {
                    dailyLimitStatus = "Uyarı";
                }
            }

            string statusLabel;
            if (assignedPoints == 0)
            {
                statusLabel = "Atanmış İş Yok";
                noWorkMembersCount += 1;
            }
            else if (completedPoints >= assignedPoints)
            {
                statusLabel = "Tamamlandı";
                onTrackMembersCount += 1;
            }
            else if (dailyLimitStatus == "Uyarı")
            {
                statusLabel = "Dikkat";
                attentionMembersCount += 1;
            }
            else if (effectiveLimit > 0 && todayPoints >= effectiveLimit)
            {
                statusLabel = "Hedefte";
                onTrackMembersCount += 1;
            }
            else
            {
                statusLabel = "İlerliyor";
            }

            totalAssignedPoints += assignedPoints;
            totalCompletedPoints += completedPoints;
            teamDailyTargetPoints += effectiveLimit;

            Func<WorkItem, object> mapStory = s => new
            {
                id = s.Id,
                sequenceNumber = s.SequenceNumber > 0 ? s.SequenceNumber : s.Id,
                displayCode = $"Story #{(s.SequenceNumber > 0 ? s.SequenceNumber : s.Id)}",
                title = s.Title,
                status = s.Status,
                priority = s.Priority,
                storyPoints = s.StoryPoints ?? 0,
                sprintId = s.SprintId,
                unresolvedDependencyCount = unresolvedCounts.TryGetValue(s.Id, out var c) ? c : 0
            };

            memberDtos.Add(new
            {
                id = member.Id,
                userId = member.Id,
                teamId = member.TeamId,
                fullName = member.FullName,
                username = member.Username,
                role = member.Role,
                dailyLimit = configuredLimit,
                effectiveLimit,
                effectiveDailyLimit = effectiveLimit,
                assignedPoints,
                completedPoints,
                completionRate,
                completionPercent = completionRate,
                completedTodayPoints = todayPoints,
                statusLabel,
                dailyStatus = statusLabel,
                hasLowProgressWarning = dailyLimitStatus == "Uyarı",
                activeStories = openStories.Count,
                activeStoryCount = openStories.Count,
                completedStories = completedStories.Count,
                completedStoryCount = completedStories.Count,
                blockedDependenciesCount,
                openStories = openStories.Select(mapStory).ToList(),
                recentStories = (periodStories.Count > 0 ? periodStories : userAllStories).Take(4).Select(mapStory).ToList()
            });
        }

        int? overallCompletionRate = totalAssignedPoints > 0
            ? Math.Min(100, (int)Math.Round((double)totalCompletedPoints / totalAssignedPoints * 100))
            : null;
        var activeUserStoriesCount = scopedStories.Count(s => s.Status != "Closed");
        var blockedStoriesCount = scopedStories.Count(s =>
            s.Status == "Blocked" || (unresolvedCounts.TryGetValue(s.Id, out var cnt) && cnt > 0));
        var assignedMembersCount = memberRows.Count - noWorkMembersCount;
        var unassignedOpenStoriesCount = stories.Count(s => !s.AssigneeUserId.HasValue && s.Status != "Closed");

        var workdays = ProgressTrackingService.GetLastNWorkdays(trendDaysCount);
        workdays.Reverse();
        var trendTotals = await _context.DailyProgressLogs.AsNoTracking()
            .Where(l => l.OrganizationId == user.OrganizationId && memberIds.Contains(l.UserId) && workdays.Contains(l.Date))
            .GroupBy(l => l.Date)
            .Select(g => new { Date = g.Key, Completed = g.Sum(x => x.CompletedPoints) })
            .ToDictionaryAsync(x => x.Date, x => Math.Max(0, x.Completed), cancellationToken);

        var trCulture = System.Globalization.CultureInfo.GetCultureInfo("tr-TR");
        var progressTrend = workdays.Select(isoDate =>
        {
            var label = DateTime.TryParse(isoDate, out var parsed)
                ? parsed.ToString("dd MMM", trCulture)
                : isoDate;
            return new
            {
                date = isoDate,
                label,
                completedPoints = trendTotals.TryGetValue(isoDate, out var val) ? val : 0,
                targetPoints = teamDailyTargetPoints
            };
        }).ToList();

        return Ok(new
        {
            teamId,
            teamName = team.Name,
            color = string.IsNullOrWhiteSpace(team.IconColor) ? "#0078D4" : team.IconColor,
            isReadOnly = !canAccessTeam,
            isOwnTeam,
            range = normalizedRange,
            dailyDate = todayStr,
            activeSprint = activeSprint == null ? null : new
            {
                id = activeSprint.Id,
                name = activeSprint.Name,
                startDate = activeSprint.StartDate,
                endDate = activeSprint.EndDate,
                isActive = activeSprint.IsActive
            },
            kpis = new
            {
                totalAssignedPoints,
                totalCompletedPoints,
                overallCompletionRate,
                activeUserStoriesCount,
                testingStoriesCount = statusBreakdown["Testing"],
                undoneStoriesCount = statusBreakdown["Undone"],
                blockedStoriesCount,
                onTrackMembersCount,
                attentionMembersCount,
                noWorkMembersCount,
                assignedMembersCount,
                unassignedOpenStoriesCount
            },
            statusBreakdown,
            members = memberDtos,
            progressTrend,
            hasTrendActivity = progressTrend.Any(p => p.completedPoints > 0)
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
            .Include(d => d.SourceSprint)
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
                sourceWorkItemSequenceNumber = d.SourceWorkItem != null ? (int?)(d.SourceWorkItem.SequenceNumber > 0 ? d.SourceWorkItem.SequenceNumber : d.SourceWorkItem.Id) : null,
                sourceWorkItemDisplayCode = d.SourceWorkItem != null
                    ? $"{(d.SourceWorkItem.Type == "UserStory" ? "Story" : d.SourceWorkItem.Type)} #{(d.SourceWorkItem.SequenceNumber > 0 ? d.SourceWorkItem.SequenceNumber : d.SourceWorkItem.Id)}"
                    : null,
                sourceWorkItemTitle = d.SourceWorkItem != null ? d.SourceWorkItem.Title : string.Empty,
                sourceWorkItemType = d.SourceWorkItem != null ? d.SourceWorkItem.Type : null,
                sourceWorkItemStatus = d.SourceWorkItem != null ? d.SourceWorkItem.Status : null,
                sourceSprintId = d.SourceSprintId,
                sourceSprintName = d.SourceSprint != null ? d.SourceSprint.Name : null,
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
