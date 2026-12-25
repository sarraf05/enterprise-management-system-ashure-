using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Ashure.Backend.Data;
using Ashure.Backend.Models;
using Ashure.Backend.Services;

namespace Ashure.Backend.Controllers;

[ApiController]
[Route("api/organizations")]
[Authorize]
public class OrganizationsController : ControllerBase
{
    private readonly AppDbContext _context;

    public OrganizationsController(AppDbContext context)
    {
        _context = context;
    }

    /// <summary>
    /// GET /api/organizations/transparency-summary?period=active|7d|14d
    /// Giriş yapan kullanıcının yalnızca kendi OrganizationId değerine ait tüm ekiplerin
    /// salt-okunur çalışma şeffaflığı özetini N+1 olmadan tekil toplu sorgularla döndürür.
    /// </summary>
    [HttpGet("transparency-summary")]
    public async Task<ActionResult<object>> GetOrganizationTransparencySummary(
        [FromQuery] string? period = null,
        [FromQuery] string? range = null,
        CancellationToken cancellationToken = default)
    {
        var currentUser = await GetCurrentUserAsync(cancellationToken);
        if (currentUser == null) return Unauthorized();

        var orgId = currentUser.OrganizationId;
        var rawPeriod = (period ?? range ?? "active").Trim().ToLowerInvariant();
        var normalizedPeriod = rawPeriod == "14d"
            ? "14d"
            : rawPeriod == "7d"
                ? "7d"
                : "active";

        var organization = await _context.Organizations.AsNoTracking()
            .Where(o => o.Id == orgId)
            .Select(o => new { o.Id, o.Name })
            .FirstOrDefaultAsync(cancellationToken);
        if (organization == null) return NotFound(new { message = "Organizasyon bulunamadı." });

        // 1. Tüm ekipler (yalnızca kendi organizasyonu)
        var teams = await _context.Teams.AsNoTracking()
            .Where(t => t.OrganizationId == orgId)
            .OrderBy(t => t.CreatedAt)
            .ThenBy(t => t.Id)
            .Select(t => new { t.Id, t.Name, t.IconColor })
            .ToListAsync(cancellationToken);

        // 2. Tüm aktif üyeler (hassas alanlar hariç explicit projeksiyon)
        var users = await _context.Users.AsNoTracking()
            .Where(u => u.OrganizationId == orgId && u.IsActive && u.TeamId.HasValue)
            .OrderBy(u => u.Role == "Leader" ? 0 : 1)
            .ThenBy(u => u.FullName)
            .Select(u => new
            {
                u.Id,
                TeamId = u.TeamId!.Value,
                u.FullName,
                u.Username,
                u.Role,
                u.DailyLimit,
                u.CreatedAt
            })
            .ToListAsync(cancellationToken);

        // 3. Açık (kapanmamış) sprintler
        var openSprints = await _context.Sprints.AsNoTracking()
            .Where(s => s.OrganizationId == orgId && !s.IsClosed)
            .OrderByDescending(s => s.IsActive)
            .ThenByDescending(s => s.StartDate)
            .Select(s => new { s.Id, s.TeamId, s.Name, s.IsActive, s.StartDate })
            .ToListAsync(cancellationToken);

        // 4. Tüm UserStory kayıtları
        var allStories = await _context.WorkItems.AsNoTracking()
            .Where(w => w.OrganizationId == orgId && w.Type == "UserStory")
            .Select(w => new
            {
                w.Id,
                w.TeamId,
                w.SprintId,
                w.Status,
                w.StoryPoints,
                w.AssigneeUserId
            })
            .ToListAsync(cancellationToken);

        // 5. Çözülmemiş bağımlılıklar
        var unresolvedDeps = await _context.WorkItemDependencies.AsNoTracking()
            .Where(d => d.OrganizationId == orgId && d.Status != "Resolved")
            .Select(d => new { d.SourceTeamId, d.SourceWorkItemId })
            .ToListAsync(cancellationToken);

        // 6. Son 3 iş günü logları (uyarı kontrolü için salt-okunur)
        var workdays = ProgressTrackingService.GetLastNWorkdays(3);
        var todayStr = workdays.First();
        var oldestWorkdayStart = DateTime.Parse(workdays.Last()).Date;

        var recentLogs = await _context.DailyProgressLogs.AsNoTracking()
            .Where(l => l.OrganizationId == orgId && workdays.Contains(l.Date))
            .Select(l => new { l.UserId, l.Date, l.CompletedPoints, l.DailyLimit })
            .ToListAsync(cancellationToken);

        // Bellek içi sözlükler (O(n), sıfır N+1)
        var activeSprintByTeam = openSprints
            .GroupBy(s => s.TeamId)
            .ToDictionary(g => g.Key, g => g.First());

        var usersByTeam = users
            .GroupBy(u => u.TeamId)
            .ToDictionary(g => g.Key, g => g.ToList());

        var storiesByTeam = allStories
            .GroupBy(s => s.TeamId)
            .ToDictionary(g => g.Key, g => g.ToList());

        var unresolvedCountByStory = unresolvedDeps
            .Where(d => d.SourceWorkItemId.HasValue)
            .GroupBy(d => d.SourceWorkItemId!.Value)
            .ToDictionary(g => g.Key, g => g.Count());

        var unresolvedDepsByTeam = unresolvedDeps
            .GroupBy(d => d.SourceTeamId)
            .ToDictionary(g => g.Key, g => g.Count());

        var logsByUserDate = recentLogs
            .GroupBy(l => (l.UserId, l.Date))
            .ToDictionary(g => g.Key, g => g.First());

        var orgAssignedPoints = 0;
        var orgCompletedPoints = 0;
        var totalMembers = 0;
        var totalActiveUserStories = 0;
        var totalCompletedUserStories = 0;
        var totalBlockedDependencies = 0;
        var totalOnTrackMembers = 0;
        var totalAttentionMembers = 0;
        var totalNoWorkMembers = 0;

        var teamDtos = new List<object>(teams.Count);

        foreach (var team in teams)
        {
            var teamUsers = usersByTeam.TryGetValue(team.Id, out var uList) ? uList : [];
            var teamStoriesAll = storiesByTeam.TryGetValue(team.Id, out var sList) ? sList : [];
            activeSprintByTeam.TryGetValue(team.Id, out var activeSprint);

            var scopedStories = normalizedPeriod == "active" && activeSprint != null
                ? teamStoriesAll.Where(s => s.SprintId == activeSprint.Id).ToList()
                : teamStoriesAll;

            var storiesByUser = scopedStories
                .Where(s => s.AssigneeUserId.HasValue)
                .GroupBy(s => s.AssigneeUserId!.Value)
                .ToDictionary(g => g.Key, g => g.ToList());

            var teamAssignedPoints = 0;
            var teamCompletedPoints = 0;
            var onTrackMembersCount = 0;
            var attentionMembersCount = 0;
            var noWorkMembersCount = 0;

            foreach (var member in teamUsers)
            {
                var periodStories = storiesByUser.TryGetValue(member.Id, out var mStories) ? mStories : [];
                var assignedPoints = periodStories.Sum(s => Math.Max(0, s.StoryPoints ?? 0));
                var completedPoints = periodStories
                    .Where(s => s.Status == "Closed" && (!unresolvedCountByStory.TryGetValue(s.Id, out var ucnt) || ucnt == 0))
                    .Sum(s => Math.Max(0, s.StoryPoints ?? 0));

                var configuredLimit = member.DailyLimit > 0 ? member.DailyLimit : ProgressTrackingService.DefaultDailyPointLimit;
                var effectiveLimit = assignedPoints > 0 ? Math.Min(configuredLimit, assignedPoints) : 0;

                var hasTodayLog = logsByUserDate.TryGetValue((member.Id, todayStr), out var todayLog);
                var todayPoints = hasTodayLog && todayLog != null ? todayLog.CompletedPoints : 0;

                var hasAllThreeExplicitLogs = workdays.All(d => logsByUserDate.ContainsKey((member.Id, d)));
                var userExistedForFullWindow = member.CreatedAt.Date <= oldestWorkdayStart;
                var allThreeBelowLimit = workdays.All(d =>
                    logsByUserDate.TryGetValue((member.Id, d), out var entry)
                        ? entry.CompletedPoints < Math.Min(entry.DailyLimit > 0 ? entry.DailyLimit : configuredLimit, assignedPoints)
                        : userExistedForFullWindow);
                var isLowProgressWarning = assignedPoints > 0
                    && completedPoints < assignedPoints
                    && member.Role != "Patron"
                    && (hasAllThreeExplicitLogs || userExistedForFullWindow)
                    && allThreeBelowLimit;

                if (assignedPoints == 0)
                {
                    noWorkMembersCount += 1;
                }
                else if (completedPoints >= assignedPoints)
                {
                    onTrackMembersCount += 1;
                }
                else if (isLowProgressWarning)
                {
                    attentionMembersCount += 1;
                }
                else if (effectiveLimit > 0 && todayPoints >= effectiveLimit)
                {
                    onTrackMembersCount += 1;
                }

                teamAssignedPoints += assignedPoints;
                teamCompletedPoints += completedPoints;
            }

            int? completionRate = teamAssignedPoints > 0
                ? Math.Min(100, (int)Math.Round((double)teamCompletedPoints / teamAssignedPoints * 100))
                : null;
            var statusLabel = teamAssignedPoints == 0
                ? "Atanmış İş Yok"
                : teamCompletedPoints >= teamAssignedPoints
                    ? "Tamamlandı"
                    : "Aktif";

            var activeUserStoriesCount = scopedStories.Count(s => s.Status != "Closed");
            var completedUserStoriesCount = scopedStories.Count(s => s.Status == "Closed");
            var blockedDependenciesCount = unresolvedDepsByTeam.TryGetValue(team.Id, out var depCnt) ? depCnt : 0;

            var leader = teamUsers.FirstOrDefault(u => u.Role == "Leader");
            var leaderName = leader == null
                ? null
                : (string.IsNullOrWhiteSpace(leader.FullName) ? leader.Username : leader.FullName);

            var isOwnTeam = currentUser.TeamId.HasValue && currentUser.TeamId.Value == team.Id;

            orgAssignedPoints += teamAssignedPoints;
            orgCompletedPoints += teamCompletedPoints;
            totalMembers += teamUsers.Count;
            totalActiveUserStories += activeUserStoriesCount;
            totalCompletedUserStories += completedUserStoriesCount;
            totalBlockedDependencies += blockedDependenciesCount;
            totalOnTrackMembers += onTrackMembersCount;
            totalAttentionMembers += attentionMembersCount;
            totalNoWorkMembers += noWorkMembersCount;

            teamDtos.Add(new
            {
                teamId = team.Id,
                teamName = team.Name,
                color = string.IsNullOrWhiteSpace(team.IconColor) ? "#0078D4" : team.IconColor,
                memberCount = teamUsers.Count,
                activeSprintName = activeSprint?.Name,
                totalAssignedPoints = teamAssignedPoints,
                totalCompletedPoints = teamCompletedPoints,
                completionRate,
                statusLabel,
                activeUserStoriesCount,
                completedUserStoriesCount,
                blockedDependenciesCount,
                onTrackMembersCount,
                attentionMembersCount,
                noWorkMembersCount,
                leaderName,
                isOwnTeam
            });
        }

        int? orgCompletionRate = orgAssignedPoints > 0
            ? Math.Min(100, (int)Math.Round((double)orgCompletedPoints / orgAssignedPoints * 100))
            : null;

        return Ok(new
        {
            organizationId = organization.Id,
            organizationName = organization.Name,
            period = normalizedPeriod,
            kpis = new
            {
                totalTeams = teams.Count,
                totalMembers,
                orgAssignedPoints,
                orgCompletedPoints,
                orgCompletionRate,
                totalActiveUserStories,
                totalCompletedUserStories,
                totalBlockedDependencies,
                onTrackMembersCount = totalOnTrackMembers,
                attentionMembersCount = totalAttentionMembers,
                noWorkMembersCount = totalNoWorkMembers
            },
            teams = teamDtos
        });
    }

    private async Task<User?> GetCurrentUserAsync(CancellationToken cancellationToken)
    {
        var idClaim = User.FindFirstValue(ClaimTypes.NameIdentifier);
        var orgClaim = User.FindFirstValue("orgId");
        if (!int.TryParse(idClaim, out var userId) || !int.TryParse(orgClaim, out var orgId)) return null;
        return await _context.Users.AsNoTracking()
            .FirstOrDefaultAsync(u => u.Id == userId && u.OrganizationId == orgId && u.IsActive, cancellationToken);
    }
}
