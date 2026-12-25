using Microsoft.EntityFrameworkCore;
using Ashure.Backend.Data;
using Ashure.Backend.Models;

namespace Ashure.Backend.Services;

public static class ProgressTrackingService
{
    public const int DefaultDailyPointLimit = 5;

    public static string ToIsoDate(DateTime dt) => dt.ToUniversalTime().ToString("yyyy-MM-dd");

    public static List<string> GetLastNWorkdays(int count, DateTime? referenceUtc = null)
    {
        var cursor = (referenceUtc ?? DateTime.UtcNow).Date;
        var days = new List<string>(count);
        while (days.Count < count)
        {
            if (cursor.DayOfWeek != DayOfWeek.Saturday && cursor.DayOfWeek != DayOfWeek.Sunday)
            {
                days.Add(cursor.ToString("yyyy-MM-dd"));
            }
            cursor = cursor.AddDays(-1);
        }
        return days;
    }

    public static async Task<Notification> CreateNotificationAsync(
        AppDbContext context,
        int organizationId,
        int userId,
        string type,
        string title,
        string message,
        int? relatedWorkItemId = null,
        string? windowKey = null)
    {
        if (!string.IsNullOrWhiteSpace(windowKey))
        {
            var existing = await context.Notifications.FirstOrDefaultAsync(n =>
                n.OrganizationId == organizationId &&
                n.UserId == userId &&
                n.Type == type &&
                n.WindowKey == windowKey);
            if (existing != null)
            {
                return existing;
            }
        }

        var notification = new Notification
        {
            OrganizationId = organizationId,
            UserId = userId,
            Type = type,
            Title = title,
            Message = message,
            RelatedWorkItemId = relatedWorkItemId,
            WindowKey = windowKey,
            IsRead = false,
            CreatedAt = DateTime.UtcNow
        };
        context.Notifications.Add(notification);
        await context.SaveChangesAsync();
        return notification;
    }

    public static async Task UpdateDailyProgressAsync(
        AppDbContext context,
        int organizationId,
        int userId,
        int deltaPoints,
        DateTime? dateUtc = null)
    {
        var user = await context.Users.AsNoTracking()
            .FirstOrDefaultAsync(u => u.Id == userId && u.OrganizationId == organizationId);
        if (user == null) return;

        var dailyLimit = user.DailyLimit > 0 ? user.DailyLimit : DefaultDailyPointLimit;
        var dateStr = ToIsoDate(dateUtc ?? DateTime.UtcNow);

        var log = await context.DailyProgressLogs.FirstOrDefaultAsync(l =>
            l.OrganizationId == organizationId && l.UserId == userId && l.Date == dateStr);

        if (log == null)
        {
            var pts = Math.Max(0, deltaPoints);
            log = new DailyProgressLog
            {
                OrganizationId = organizationId,
                UserId = userId,
                Date = dateStr,
                CompletedPoints = pts,
                DailyLimit = dailyLimit,
                IsBelowLimit = pts < dailyLimit
            };
            context.DailyProgressLogs.Add(log);
        }
        else
        {
            log.CompletedPoints = Math.Max(0, log.CompletedPoints + deltaPoints);
            log.DailyLimit = dailyLimit;
            log.IsBelowLimit = log.CompletedPoints < dailyLimit;
        }

        await context.SaveChangesAsync();
    }

    public static async Task<string> EvaluateLowProgressForUserAsync(AppDbContext context, User user)
    {
        if (!user.IsActive || user.Role == "Patron") return "Atanmış İş Yok";

        var configuredLimit = user.DailyLimit > 0 ? user.DailyLimit : DefaultDailyPointLimit;

        var activeSprint = user.TeamId.HasValue
            ? await context.Sprints.AsNoTracking()
                .Where(s => s.OrganizationId == user.OrganizationId && s.TeamId == user.TeamId.Value && !s.IsClosed)
                .OrderByDescending(s => s.IsActive)
                .ThenByDescending(s => s.StartDate)
                .FirstOrDefaultAsync()
            : null;

        var assignedStories = user.TeamId.HasValue
            ? await context.WorkItems.AsNoTracking()
                .Where(w => w.OrganizationId == user.OrganizationId
                    && w.TeamId == user.TeamId.Value
                    && w.Type == "UserStory"
                    && w.AssigneeUserId == user.Id
                    && (activeSprint == null || w.SprintId == activeSprint.Id))
                .ToListAsync()
            : new List<WorkItem>();

        var assignedPoints = assignedStories.Sum(s => Math.Max(0, s.StoryPoints ?? 0));
        var closedStoryIds = assignedStories.Where(s => s.Status == "Closed").Select(s => s.Id).ToList();
        var lockedStoryIds = closedStoryIds.Count > 0
            ? await context.WorkItemDependencies.AsNoTracking()
                .Where(d => d.OrganizationId == user.OrganizationId
                    && d.SourceWorkItemId.HasValue
                    && closedStoryIds.Contains(d.SourceWorkItemId.Value)
                    && d.Status != "Resolved")
                .Select(d => d.SourceWorkItemId!.Value)
                .Distinct()
                .ToListAsync()
            : new List<int>();
        var lockedSet = new HashSet<int>(lockedStoryIds);
        var completedPoints = assignedStories
            .Where(s => s.Status == "Closed" && !lockedSet.Contains(s.Id))
            .Sum(s => Math.Max(0, s.StoryPoints ?? 0));

        if (assignedPoints == 0)
            return "Atanmış İş Yok";

        if (completedPoints >= assignedPoints)
            return "Tamamlandı";

        var effectiveLimit = Math.Min(configuredLimit, assignedPoints);
        var workdays = GetLastNWorkdays(3);
        var logs = await context.DailyProgressLogs.AsNoTracking()
            .Where(l => l.OrganizationId == user.OrganizationId && l.UserId == user.Id && workdays.Contains(l.Date))
            .ToListAsync();

        var logMap = logs.ToDictionary(l => l.Date, l => l);
        var hasAllThreeExplicitLogs = workdays.All(d => logMap.ContainsKey(d));
        var oldestWorkdayStart = DateTime.Parse(workdays.Last()).Date;
        var userExistedForFullWindow = user.CreatedAt.Date <= oldestWorkdayStart;

        var allThreeBelowLimit = workdays.All(d =>
            logMap.TryGetValue(d, out var entry)
                ? entry.CompletedPoints < Math.Min(entry.DailyLimit > 0 ? entry.DailyLimit : configuredLimit, assignedPoints)
                : userExistedForFullWindow);

        if ((hasAllThreeExplicitLogs || userExistedForFullWindow) && allThreeBelowLimit)
        {
            var windowKey = $"low-progress:{user.Id}:{workdays.Last()}:{workdays.First()}";
            var displayName = string.IsNullOrWhiteSpace(user.FullName) ? user.Username : user.FullName;

            await CreateNotificationAsync(
                context,
                user.OrganizationId,
                user.Id,
                "LowProgressWarning",
                "Günlük Hedef Altında İlerleme",
                $"Son 3 iş gününde ({workdays.Last()} - {workdays.First()}) efektif günlük puan hedefiniz olan {effectiveLimit} SP altında kaldınız.",
                null,
                windowKey);

            if (user.TeamId.HasValue)
            {
                var leaders = await context.Users.AsNoTracking()
                    .Where(u => u.OrganizationId == user.OrganizationId
                        && u.TeamId == user.TeamId.Value
                        && u.Role == "Leader"
                        && u.IsActive
                        && u.Id != user.Id)
                    .ToListAsync();

                foreach (var leader in leaders)
                {
                    await CreateNotificationAsync(
                        context,
                        user.OrganizationId,
                        leader.Id,
                        "LowProgressWarning",
                        "Ekip Üyesi İlerleme Uyarısı",
                        $"{displayName} son 3 iş gününde ({workdays.Last()} - {workdays.First()}) efektif günlük puan hedefi olan {effectiveLimit} SP altında kaldı.",
                        null,
                        windowKey);
                }
            }

            return "Uyarı";
        }

        var todayStr = workdays.First();
        if (logMap.TryGetValue(todayStr, out var todayLog) && todayLog.CompletedPoints < effectiveLimit)
        {
            return "Limit Altında";
        }

        return "Hedefte";
    }
}
