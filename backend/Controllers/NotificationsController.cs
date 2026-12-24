using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Ashure.Backend.Data;
using Ashure.Backend.Models;

namespace Ashure.Backend.Controllers;

[ApiController]
[Route("api/notifications")]
[Authorize]
public class NotificationsController : ControllerBase
{
    private readonly AppDbContext _context;

    public NotificationsController(AppDbContext context)
    {
        _context = context;
    }

    [HttpGet]
    public async Task<ActionResult<object>> GetNotifications()
    {
        var user = await GetCurrentUserAsync();
        if (user == null) return Unauthorized();

        var items = await _context.Notifications.AsNoTracking()
            .Where(n => n.OrganizationId == user.OrganizationId && n.UserId == user.Id)
            .OrderByDescending(n => n.CreatedAt)
            .ThenByDescending(n => n.Id)
            .Take(50)
            .Select(n => new
            {
                id = n.Id,
                type = n.Type,
                title = n.Title,
                message = n.Message,
                relatedWorkItemId = n.RelatedWorkItemId,
                isRead = n.IsRead,
                createdAt = n.CreatedAt
            })
            .ToListAsync();

        var unreadCount = await _context.Notifications.CountAsync(n =>
            n.OrganizationId == user.OrganizationId && n.UserId == user.Id && !n.IsRead);

        return Ok(new { items, unreadCount });
    }

    [HttpPatch("read-all")]
    public async Task<ActionResult<object>> MarkAllRead()
    {
        var user = await GetCurrentUserAsync();
        if (user == null) return Unauthorized();

        var unread = await _context.Notifications
            .Where(n => n.OrganizationId == user.OrganizationId && n.UserId == user.Id && !n.IsRead)
            .ToListAsync();

        foreach (var n in unread) n.IsRead = true;
        await _context.SaveChangesAsync();

        return Ok(new { unreadCount = 0 });
    }

    [HttpPatch("{id:int}/read")]
    public async Task<ActionResult<object>> MarkRead(int id)
    {
        var user = await GetCurrentUserAsync();
        if (user == null) return Unauthorized();

        var notification = await _context.Notifications.FirstOrDefaultAsync(n =>
            n.Id == id && n.OrganizationId == user.OrganizationId && n.UserId == user.Id);
        if (notification == null) return NotFound(new { message = "Bildirim bulunamadı." });

        notification.IsRead = true;
        await _context.SaveChangesAsync();

        var unreadCount = await _context.Notifications.CountAsync(n =>
            n.OrganizationId == user.OrganizationId && n.UserId == user.Id && !n.IsRead);

        return Ok(new { id = notification.Id, isRead = true, unreadCount });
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
