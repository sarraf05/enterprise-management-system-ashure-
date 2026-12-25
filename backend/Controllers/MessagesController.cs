using System.Collections.Concurrent;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Ashure.Backend.Data;
using Ashure.Backend.DTOs;
using Ashure.Backend.Models;
using Ashure.Backend.Services;

namespace Ashure.Backend.Controllers;

[ApiController]
[Route("api/messages")]
[Authorize]
public class MessagesController : ControllerBase
{
    private const int RateLimitMaxPerMinute = 20;
    private const string DecryptErrorPlaceholder = "[Bu mesaj içeriği doğrulanamadı veya anahtar uyuşmazlığı nedeniyle çözülemedi.]";

    private static readonly ConcurrentDictionary<int, Queue<DateTime>> RateBuckets = new();
    private static readonly Regex UserMentionRegex = new(@"(?:^|[\s(,.;:!?])@([a-zA-Z0-9._-]{2,64})", RegexOptions.Compiled);
    private static readonly Regex WorkItemMentionRegex = new(@"(?:^|[\s(,.;:!?])#(Epic|Feature|UserStory|Story|Task|Bug)[-\s#](\d+)", RegexOptions.Compiled | RegexOptions.IgnoreCase);

    private readonly AppDbContext _context;
    private readonly IMessageEncryptionService _encryption;

    public MessagesController(AppDbContext context, IMessageEncryptionService encryption)
    {
        _context = context;
        _encryption = encryption;
    }

    private async Task<User?> GetCurrentUserAsync()
    {
        var rawId = User.FindFirstValue(ClaimTypes.NameIdentifier) ?? User.FindFirstValue("sub");
        if (!int.TryParse(rawId, out var userId)) return null;
        return await _context.Users.FirstOrDefaultAsync(u => u.Id == userId && u.IsActive);
    }

    private static bool TryConsumeRateLimit(int userId)
    {
        var now = DateTime.UtcNow;
        var queue = RateBuckets.GetOrAdd(userId, _ => new Queue<DateTime>());
        lock (queue)
        {
            while (queue.Count > 0 && (now - queue.Peek()).TotalSeconds >= 60)
            {
                queue.Dequeue();
            }
            if (queue.Count >= RateLimitMaxPerMinute) return false;
            queue.Enqueue(now);
            return true;
        }
    }

    private static string GetTypePrefix(string type) => type switch
    {
        "UserStory" => "Story",
        _ => type
    };

    private async Task<UnreadMessageCountsDto> GetUnreadCountsAsync(int orgId, int userId)
    {
        var grouped = await _context.MessageParticipants.AsNoTracking()
            .Where(mp => mp.OrganizationId == orgId && mp.UserId == userId && !mp.IsRead)
            .GroupBy(mp => mp.Role)
            .Select(g => new { Role = g.Key, Count = g.Count() })
            .ToListAsync();

        var inbox = grouped.FirstOrDefault(x => x.Role == "To")?.Count ?? 0;
        var cc = grouped.FirstOrDefault(x => x.Role == "Cc")?.Count ?? 0;
        return new UnreadMessageCountsDto { Inbox = inbox, Cc = cc, Total = inbox + cc };
    }

    private async Task<bool> CanAccessThreadAsync(MessageThread thread, int orgId, int userId)
    {
        if (thread.OrganizationId != orgId) return false;
        if (thread.CreatedByUserId == userId) return true;
        return await _context.MessageParticipants.AsNoTracking()
            .AnyAsync(mp => mp.OrganizationId == orgId && mp.ThreadId == thread.Id && mp.UserId == userId);
    }

    private async Task<string> SafeDecryptSubjectAsync(MessageThread thread, User user)
    {
        try
        {
            return _encryption.Decrypt(
                thread.SubjectCiphertext,
                thread.SubjectNonce,
                thread.SubjectTag,
                user.OrganizationId,
                thread.KeyVersion);
        }
        catch (CryptographicException)
        {
            await AuthSecurityService.WriteAuditAsync(
                _context, user.OrganizationId, user.Id, user.TeamId,
                "MESSAGE_DECRYPT_FAILED", "MessageThread", thread.Id.ToString(),
                $"Konu başlığı bütünlük hatası (KeyVersion={thread.KeyVersion})",
                HttpContext.Connection.RemoteIpAddress?.ToString());
            return DecryptErrorPlaceholder;
        }
    }

    private async Task<(string Text, bool Failed)> SafeDecryptBodyAsync(Message message, User user)
    {
        try
        {
            var text = _encryption.Decrypt(
                message.BodyCiphertext,
                message.BodyNonce,
                message.BodyTag,
                user.OrganizationId,
                message.KeyVersion);
            return (text, false);
        }
        catch (CryptographicException)
        {
            await AuthSecurityService.WriteAuditAsync(
                _context, user.OrganizationId, user.Id, user.TeamId,
                "MESSAGE_DECRYPT_FAILED", "Message", message.Id.ToString(),
                $"Mesaj gövdesi bütünlük hatası (ThreadId={message.ThreadId}, KeyVersion={message.KeyVersion})",
                HttpContext.Connection.RemoteIpAddress?.ToString());
            return (DecryptErrorPlaceholder, true);
        }
    }

    private async Task<(HashSet<int> UserIds, HashSet<int> WorkItemIds)> ExtractReferencesAsync(string body, int orgId)
    {
        var usernames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (Match m in UserMentionRegex.Matches(body))
        {
            usernames.Add(m.Groups[1].Value.ToLowerInvariant());
        }

        var matchedUsers = new HashSet<int>();
        if (usernames.Count > 0)
        {
            var ids = await _context.Users.AsNoTracking()
                .Where(u => u.OrganizationId == orgId && u.IsActive && usernames.Contains(u.Username.ToLower()))
                .Select(u => u.Id)
                .ToListAsync();
            foreach (var id in ids) matchedUsers.Add(id);
        }

        var matchedWorkItems = new HashSet<int>();
        foreach (Match m in WorkItemMentionRegex.Matches(body))
        {
            if (!int.TryParse(m.Groups[2].Value, out var seq) || seq <= 0) continue;
            var rawType = m.Groups[1].Value.ToLowerInvariant();
            var normalizedType = rawType switch
            {
                "story" or "userstory" => "UserStory",
                "epic" => "Epic",
                "feature" => "Feature",
                "task" => "Task",
                _ => "Bug"
            };
            var wiId = await _context.WorkItems.AsNoTracking()
                .Where(w => w.OrganizationId == orgId && w.Type == normalizedType && w.SequenceNumber == seq)
                .OrderBy(w => w.Id)
                .Select(w => (int?)w.Id)
                .FirstOrDefaultAsync();
            if (wiId.HasValue) matchedWorkItems.Add(wiId.Value);
        }

        return (matchedUsers, matchedWorkItems);
    }

    [HttpGet("unread-count")]
    public async Task<IActionResult> GetUnreadCount()
    {
        var user = await GetCurrentUserAsync();
        if (user == null) return Unauthorized();
        return Ok(await GetUnreadCountsAsync(user.OrganizationId, user.Id));
    }

    [HttpGet("autocomplete")]
    public async Task<IActionResult> Autocomplete([FromQuery] string type = "user", [FromQuery] string q = "")
    {
        var user = await GetCurrentUserAsync();
        if (user == null) return Unauthorized();
        var query = (q ?? string.Empty).Trim().ToLowerInvariant();

        if (string.Equals(type, "workitem", StringComparison.OrdinalIgnoreCase))
        {
            var items = await _context.WorkItems.AsNoTracking()
                .Include(w => w.Team)
                .Where(w => w.OrganizationId == user.OrganizationId &&
                    (query == "" ||
                     w.Title.ToLower().Contains(query) ||
                     w.Type.ToLower().Contains(query) ||
                     w.SequenceNumber.ToString().Contains(query) ||
                     (w.Team != null && w.Team.Name.ToLower().Contains(query))))
                .OrderByDescending(w => w.Id)
                .Take(12)
                .Select(w => new
                {
                    w.Id,
                    w.TeamId,
                    teamName = w.Team != null ? w.Team.Name : string.Empty,
                    w.Type,
                    sequenceNumber = w.SequenceNumber > 0 ? w.SequenceNumber : w.Id,
                    displayCode = $"{GetTypePrefix(w.Type)} #{(w.SequenceNumber > 0 ? w.SequenceNumber : w.Id)}",
                    mentionToken = $"{GetTypePrefix(w.Type)}-{(w.SequenceNumber > 0 ? w.SequenceNumber : w.Id)}",
                    w.Title,
                    w.Status,
                    w.Priority
                })
                .ToListAsync();
            return Ok(items);
        }

        var users = await _context.Users.AsNoTracking()
            .Include(u => u.Team)
            .Where(u => u.OrganizationId == user.OrganizationId && u.IsActive &&
                (query == "" ||
                 u.Username.ToLower().Contains(query) ||
                 u.FullName.ToLower().Contains(query) ||
                 (u.Team != null && u.Team.Name.ToLower().Contains(query))))
            .OrderBy(u => u.FullName)
            .Take(12)
            .Select(u => new
            {
                u.Id,
                u.Username,
                u.FullName,
                u.Role,
                teamName = u.Team != null ? u.Team.Name : null
            })
            .ToListAsync();
        return Ok(users);
    }

    [HttpGet("threads")]
    public async Task<IActionResult> GetThreads([FromQuery] string folder = "inbox", [FromQuery] string search = "", [FromQuery] int pageSize = 50, CancellationToken ct = default)
    {
        var user = await GetCurrentUserAsync();
        if (user == null) return Unauthorized();

        var normalizedFolder = folder?.ToLowerInvariant() switch
        {
            "cc" => "cc",
            "sent" => "sent",
            _ => "inbox"
        };
        var needle = (search ?? string.Empty).Trim().ToLowerInvariant();
        var clampedPageSize = Math.Clamp(pageSize, 1, 50);

        List<MessageThread> threads;
        if (normalizedFolder == "sent")
        {
            threads = await _context.MessageThreads.AsNoTracking()
                .Where(t => t.OrganizationId == user.OrganizationId &&
                    (t.CreatedByUserId == user.Id || t.Messages.Any(m => m.SenderId == user.Id)))
                .OrderByDescending(t => t.LastMessageAt)
                .Take(clampedPageSize)
                .ToListAsync(ct);
        }
        else
        {
            var role = normalizedFolder == "cc" ? "Cc" : "To";
            threads = await _context.MessageThreads.AsNoTracking()
                .Where(t => t.OrganizationId == user.OrganizationId &&
                    t.Participants.Any(p => p.UserId == user.Id && p.Role == role))
                .OrderByDescending(t => t.LastMessageAt)
                .Take(clampedPageSize)
                .ToListAsync(ct);
        }

        var threadIds = threads.Select(t => t.Id).ToList();
        var participants = await _context.MessageParticipants.AsNoTracking()
            .Where(p => p.OrganizationId == user.OrganizationId && threadIds.Contains(p.ThreadId))
            .ToListAsync();

        var lastMessages = await _context.Messages.AsNoTracking()
            .Include(m => m.Sender)
            .Where(m => m.OrganizationId == user.OrganizationId && threadIds.Contains(m.ThreadId))
            .OrderByDescending(m => m.CreatedAt)
            .ThenByDescending(m => m.Id)
            .ToListAsync();

        var items = new List<MessageThreadListItemDto>(threads.Count);
        foreach (var th in threads)
        {
            var subject = await SafeDecryptSubjectAsync(th, user);
            var thParts = participants.Where(p => p.ThreadId == th.Id).ToList();
            var thMsgs = lastMessages.Where(m => m.ThreadId == th.Id).ToList();
            var lastMsg = thMsgs.FirstOrDefault();
            var myPart = thParts.FirstOrDefault(p => p.UserId == user.Id);

            items.Add(new MessageThreadListItemDto
            {
                Id = th.Id,
                Subject = subject,
                KeyVersion = th.KeyVersion,
                CreatedByUserId = th.CreatedByUserId,
                CreatedAt = th.CreatedAt,
                LastMessageAt = th.LastMessageAt,
                LastSenderName = lastMsg?.Sender?.FullName ?? string.Empty,
                LastSenderUsername = lastMsg?.Sender?.Username ?? string.Empty,
                MessageCount = thMsgs.Count,
                IsRead = myPart?.IsRead ?? true,
                ParticipantCount = thParts.Count,
                ToCount = thParts.Count(p => p.Role == "To"),
                CcCount = thParts.Count(p => p.Role == "Cc")
            });
        }

        if (!string.IsNullOrEmpty(needle))
        {
            items = items.Where(i =>
                i.Subject.ToLowerInvariant().Contains(needle) ||
                i.LastSenderName.ToLowerInvariant().Contains(needle) ||
                i.LastSenderUsername.ToLowerInvariant().Contains(needle)).ToList();
        }

        return Ok(new
        {
            folder = normalizedFolder,
            items,
            unreadCount = await GetUnreadCountsAsync(user.OrganizationId, user.Id)
        });
    }

    [HttpGet("threads/{threadId:int}")]
    public async Task<IActionResult> GetThread(int threadId)
    {
        var user = await GetCurrentUserAsync();
        if (user == null) return Unauthorized();

        var thread = await _context.MessageThreads.AsNoTracking()
            .Include(t => t.CreatedByUser)
            .FirstOrDefaultAsync(t => t.Id == threadId && t.OrganizationId == user.OrganizationId);
        if (thread == null) return NotFound(new { message = "Mesaj konusu bulunamadı." });

        if (!await CanAccessThreadAsync(thread, user.OrganizationId, user.Id))
        {
            await AuthSecurityService.WriteAuditAsync(
                _context, user.OrganizationId, user.Id, user.TeamId,
                "MESSAGE_UNAUTHORIZED_ACCESS", "MessageThread", threadId.ToString(),
                "Yetkisiz konu görüntüleme denemesi engellendi.",
                HttpContext.Connection.RemoteIpAddress?.ToString());
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Bu mesaj konusunu görüntüleme yetkiniz bulunmamaktadır." });
        }

        var subject = await SafeDecryptSubjectAsync(thread, user);
        var participants = await _context.MessageParticipants.AsNoTracking()
            .Include(p => p.User).ThenInclude(u => u!.Team)
            .Where(p => p.OrganizationId == user.OrganizationId && p.ThreadId == threadId)
            .ToListAsync();

        var msgs = await _context.Messages.AsNoTracking()
            .Include(m => m.Sender)
            .Include(m => m.Mentions).ThenInclude(mm => mm.MentionedUser)
            .Include(m => m.Mentions).ThenInclude(mm => mm.LinkedWorkItem)
            .Where(m => m.OrganizationId == user.OrganizationId && m.ThreadId == threadId)
            .OrderBy(m => m.CreatedAt).ThenBy(m => m.Id)
            .ToListAsync();

        var linkedMap = new Dictionary<int, LinkedWorkItemSummaryDto>();
        var msgDtos = new List<MessageItemDto>(msgs.Count);
        foreach (var m in msgs)
        {
            var (body, failed) = await SafeDecryptBodyAsync(m, user);
            var mentionedUsers = m.Mentions
                .Where(mm => mm.MentionedUser != null && mm.MentionedUser.OrganizationId == user.OrganizationId)
                .Select(mm => new MentionedUserSummaryDto
                {
                    Id = mm.MentionedUser!.Id,
                    Username = mm.MentionedUser.Username,
                    FullName = mm.MentionedUser.FullName
                }).ToList();

            var linkedWis = new List<LinkedWorkItemSummaryDto>();
            foreach (var mm in m.Mentions.Where(x => x.LinkedWorkItemId.HasValue))
            {
                var wi = mm.LinkedWorkItem;
                var dto = wi == null || wi.OrganizationId != user.OrganizationId
                    ? new LinkedWorkItemSummaryDto
                    {
                        Id = mm.LinkedWorkItemId!.Value,
                        IsDeleted = true,
                        DisplayCode = "Silinmiş Öğe",
                        Title = "Silinmiş İş Öğesi"
                    }
                    : new LinkedWorkItemSummaryDto
                    {
                        Id = wi.Id,
                        TeamId = wi.TeamId,
                        IsDeleted = false,
                        Type = wi.Type,
                        SequenceNumber = wi.SequenceNumber > 0 ? wi.SequenceNumber : wi.Id,
                        DisplayCode = $"{GetTypePrefix(wi.Type)} #{(wi.SequenceNumber > 0 ? wi.SequenceNumber : wi.Id)}",
                        MentionToken = $"{GetTypePrefix(wi.Type)}-{(wi.SequenceNumber > 0 ? wi.SequenceNumber : wi.Id)}",
                        Title = wi.Title,
                        Status = wi.Status,
                        Priority = wi.Priority
                    };
                linkedWis.Add(dto);
                linkedMap[dto.Id] = dto;
            }

            msgDtos.Add(new MessageItemDto
            {
                Id = m.Id,
                ThreadId = m.ThreadId,
                SenderId = m.SenderId,
                SenderName = m.Sender?.FullName ?? string.Empty,
                SenderUsername = m.Sender?.Username ?? string.Empty,
                SenderRole = m.Sender?.Role ?? "Member",
                Body = body,
                KeyVersion = m.KeyVersion,
                DecryptFailed = failed,
                CreatedAt = m.CreatedAt,
                MentionedUsers = mentionedUsers,
                LinkedWorkItems = linkedWis
            });
        }

        MessageParticipantDto MapPart(MessageParticipant p) => new()
        {
            UserId = p.UserId,
            Username = p.User?.Username ?? string.Empty,
            FullName = p.User?.FullName ?? string.Empty,
            Role = p.Role,
            TeamName = p.User?.Team?.Name,
            IsRead = p.IsRead,
            LastReadAt = p.LastReadAt
        };

        return Ok(new MessageThreadDetailDto
        {
            Id = thread.Id,
            Subject = subject,
            KeyVersion = thread.KeyVersion,
            CreatedByUserId = thread.CreatedByUserId,
            CreatedByName = thread.CreatedByUser?.FullName ?? string.Empty,
            CreatedByUsername = thread.CreatedByUser?.Username ?? string.Empty,
            CreatedAt = thread.CreatedAt,
            LastMessageAt = thread.LastMessageAt,
            ToParticipants = participants.Where(p => p.Role == "To").Select(MapPart).ToList(),
            CcParticipants = participants.Where(p => p.Role == "Cc").Select(MapPart).ToList(),
            LinkedWorkItems = linkedMap.Values.ToList(),
            Messages = msgDtos,
            UnreadCount = await GetUnreadCountsAsync(user.OrganizationId, user.Id)
        });
    }

    [HttpPost("threads")]
    public async Task<IActionResult> CreateThread([FromBody] CreateMessageThreadRequestDto request)
    {
        var user = await GetCurrentUserAsync();
        if (user == null) return Unauthorized();
        if (!TryConsumeRateLimit(user.Id))
            return StatusCode(StatusCodes.Status429TooManyRequests, new { message = "Çok sık mesaj gönderiyorsunuz. Lütfen kısa süre sonra tekrar deneyiniz." });

        var subject = (request.Subject ?? string.Empty).Trim();
        var body = (request.Body ?? string.Empty).Trim();
        if (string.IsNullOrEmpty(subject) || subject.Length > 200)
            return BadRequest(new { message = "Konu başlığı zorunludur ve en fazla 200 karakter olabilir." });
        if (string.IsNullOrEmpty(body) || body.Length > 5000)
            return BadRequest(new { message = "Mesaj içeriği zorunludur ve en fazla 5000 karakter olabilir." });

        var toIds = request.ToUserIds.Where(id => id > 0).Distinct().ToList();
        var ccIds = request.CcUserIds.Where(id => id > 0 && !toIds.Contains(id)).Distinct().ToList();
        if (toIds.Count == 0)
            return BadRequest(new { message = "En az bir alıcı (Kime / To) seçmelisiniz." });

        var (parsedUsers, parsedWis) = await ExtractReferencesAsync(body, user.OrganizationId);
        var mentionIds = request.MentionedUserIds.Where(id => id > 0).Union(parsedUsers).Distinct().ToList();
        var workItemIds = request.LinkedWorkItemIds.Where(id => id > 0).Union(parsedWis).Distinct().ToList();

        var allUserIds = toIds.Union(ccIds).Union(mentionIds).Distinct().ToList();
        var validUserCount = await _context.Users.CountAsync(u =>
            u.OrganizationId == user.OrganizationId && u.IsActive && allUserIds.Contains(u.Id));
        if (validUserCount != allUserIds.Count)
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Seçilen veya etiketlenen kullanıcılardan biri bu organizasyonda bulunamadı." });

        if (workItemIds.Count > 0)
        {
            var validWiCount = await _context.WorkItems.CountAsync(w =>
                w.OrganizationId == user.OrganizationId && workItemIds.Contains(w.Id));
            if (validWiCount != workItemIds.Count)
                return StatusCode(StatusCodes.Status403Forbidden, new { message = "Bağlanan iş öğelerinden biri bu organizasyonda bulunamadı." });
        }

        var encSubject = _encryption.Encrypt(subject, user.OrganizationId);
        var encBody = _encryption.Encrypt(body, user.OrganizationId);
        var now = DateTime.UtcNow;

        var thread = new MessageThread
        {
            OrganizationId = user.OrganizationId,
            SubjectCiphertext = encSubject.Ciphertext,
            SubjectNonce = encSubject.Nonce,
            SubjectTag = encSubject.Tag,
            KeyVersion = encSubject.KeyVersion,
            CreatedByUserId = user.Id,
            CreatedAt = now,
            LastMessageAt = now
        };
        _context.MessageThreads.Add(thread);
        await _context.SaveChangesAsync();

        foreach (var uid in toIds)
        {
            _context.MessageParticipants.Add(new MessageParticipant
            {
                OrganizationId = user.OrganizationId,
                ThreadId = thread.Id,
                UserId = uid,
                Role = "To",
                IsRead = uid == user.Id,
                LastReadAt = uid == user.Id ? now : null
            });
        }

        var finalCc = ccIds.Union(mentionIds.Where(m => !toIds.Contains(m) && m != user.Id)).Distinct();
        foreach (var uid in finalCc)
        {
            _context.MessageParticipants.Add(new MessageParticipant
            {
                OrganizationId = user.OrganizationId,
                ThreadId = thread.Id,
                UserId = uid,
                Role = "Cc",
                IsRead = uid == user.Id,
                LastReadAt = uid == user.Id ? now : null
            });
        }

        var message = new Message
        {
            OrganizationId = user.OrganizationId,
            ThreadId = thread.Id,
            SenderId = user.Id,
            BodyCiphertext = encBody.Ciphertext,
            BodyNonce = encBody.Nonce,
            BodyTag = encBody.Tag,
            KeyVersion = encBody.KeyVersion,
            CreatedAt = now
        };
        _context.Messages.Add(message);
        await _context.SaveChangesAsync();

        foreach (var mid in mentionIds)
        {
            _context.MessageMentions.Add(new MessageMention { OrganizationId = user.OrganizationId, MessageId = message.Id, MentionedUserId = mid });
            if (mid != user.Id)
            {
                _context.Notifications.Add(new Notification
                {
                    OrganizationId = user.OrganizationId,
                    UserId = mid,
                    Type = "MessageMention",
                    Title = "Bir konuda etiketlendiniz",
                    Message = $"{user.FullName} sizi bir mesaj konusunda etiketledi.",
                    WindowKey = $"msg-mention:{message.Id}:{mid}",
                    CreatedAt = now
                });
            }
        }
        foreach (var wid in workItemIds)
        {
            _context.MessageMentions.Add(new MessageMention { OrganizationId = user.OrganizationId, MessageId = message.Id, LinkedWorkItemId = wid });
        }
        await _context.SaveChangesAsync();

        await AuthSecurityService.WriteAuditAsync(
            _context, user.OrganizationId, user.Id, user.TeamId,
            "MESSAGE_THREAD_CREATED", "MessageThread", thread.Id.ToString(),
            $"To={toIds.Count}, Cc={ccIds.Count}, Mentions={mentionIds.Count}",
            HttpContext.Connection.RemoteIpAddress?.ToString());

        return StatusCode(StatusCodes.Status201Created, new
        {
            id = thread.Id,
            messageId = message.Id,
            unreadCount = await GetUnreadCountsAsync(user.OrganizationId, user.Id)
        });
    }

    [HttpPost("threads/{threadId:int}/reply")]
    public async Task<IActionResult> Reply(int threadId, [FromBody] ReplyMessageRequestDto request)
    {
        var user = await GetCurrentUserAsync();
        if (user == null) return Unauthorized();
        if (!TryConsumeRateLimit(user.Id))
            return StatusCode(StatusCodes.Status429TooManyRequests, new { message = "Çok sık mesaj gönderiyorsunuz. Lütfen kısa süre sonra tekrar deneyiniz." });

        var thread = await _context.MessageThreads.FirstOrDefaultAsync(t => t.Id == threadId && t.OrganizationId == user.OrganizationId);
        if (thread == null) return NotFound(new { message = "Mesaj konusu bulunamadı." });

        if (!await CanAccessThreadAsync(thread, user.OrganizationId, user.Id))
        {
            await AuthSecurityService.WriteAuditAsync(
                _context, user.OrganizationId, user.Id, user.TeamId,
                "MESSAGE_UNAUTHORIZED_ACCESS", "MessageThread", threadId.ToString(),
                "Yetkisiz yanıtlama denemesi engellendi.",
                HttpContext.Connection.RemoteIpAddress?.ToString());
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Bu mesaj konusuna yanıt verme yetkiniz bulunmamaktadır." });
        }

        var body = (request.Body ?? string.Empty).Trim();
        if (string.IsNullOrEmpty(body) || body.Length > 5000)
            return BadRequest(new { message = "Yanıt içeriği zorunludur ve en fazla 5000 karakter olabilir." });

        var (parsedUsers, parsedWis) = await ExtractReferencesAsync(body, user.OrganizationId);
        var mentionIds = request.MentionedUserIds.Where(id => id > 0).Union(parsedUsers).Distinct().ToList();
        var workItemIds = request.LinkedWorkItemIds.Where(id => id > 0).Union(parsedWis).Distinct().ToList();

        if (mentionIds.Count > 0)
        {
            var validUsers = await _context.Users.CountAsync(u => u.OrganizationId == user.OrganizationId && u.IsActive && mentionIds.Contains(u.Id));
            if (validUsers != mentionIds.Count)
                return StatusCode(StatusCodes.Status403Forbidden, new { message = "Etiketlenen kullanıcılardan biri bu organizasyonda bulunamadı." });
        }

        if (workItemIds.Count > 0)
        {
            var validWis = await _context.WorkItems.CountAsync(w => w.OrganizationId == user.OrganizationId && workItemIds.Contains(w.Id));
            if (validWis != workItemIds.Count)
                return StatusCode(StatusCodes.Status403Forbidden, new { message = "Bağlanan iş öğelerinden biri bu organizasyonda bulunamadı." });
        }

        var encBody = _encryption.Encrypt(body, user.OrganizationId);
        var now = DateTime.UtcNow;

        var message = new Message
        {
            OrganizationId = user.OrganizationId,
            ThreadId = threadId,
            SenderId = user.Id,
            BodyCiphertext = encBody.Ciphertext,
            BodyNonce = encBody.Nonce,
            BodyTag = encBody.Tag,
            KeyVersion = encBody.KeyVersion,
            CreatedAt = now
        };
        _context.Messages.Add(message);
        thread.LastMessageAt = now;

        var existingParticipants = await _context.MessageParticipants
            .Where(p => p.OrganizationId == user.OrganizationId && p.ThreadId == threadId)
            .ToListAsync();
        foreach (var p in existingParticipants)
        {
            if (p.UserId == user.Id)
            {
                p.IsRead = true;
                p.LastReadAt = now;
            }
            else
            {
                p.IsRead = false;
            }
        }

        var existingIds = existingParticipants.Select(p => p.UserId).ToHashSet();
        foreach (var mid in mentionIds)
        {
            if (mid != user.Id && mid != thread.CreatedByUserId && !existingIds.Contains(mid))
            {
                _context.MessageParticipants.Add(new MessageParticipant
                {
                    OrganizationId = user.OrganizationId,
                    ThreadId = threadId,
                    UserId = mid,
                    Role = "Cc",
                    IsRead = false
                });
            }
        }

        await _context.SaveChangesAsync();

        foreach (var mid in mentionIds)
        {
            _context.MessageMentions.Add(new MessageMention { OrganizationId = user.OrganizationId, MessageId = message.Id, MentionedUserId = mid });
            if (mid != user.Id)
            {
                _context.Notifications.Add(new Notification
                {
                    OrganizationId = user.OrganizationId,
                    UserId = mid,
                    Type = "MessageMention",
                    Title = "Bir konuda etiketlendiniz",
                    Message = $"{user.FullName} sizi bir mesaj konusunda etiketledi.",
                    WindowKey = $"msg-mention:{message.Id}:{mid}",
                    CreatedAt = now
                });
            }
        }
        foreach (var wid in workItemIds)
        {
            _context.MessageMentions.Add(new MessageMention { OrganizationId = user.OrganizationId, MessageId = message.Id, LinkedWorkItemId = wid });
        }
        await _context.SaveChangesAsync();

        await AuthSecurityService.WriteAuditAsync(
            _context, user.OrganizationId, user.Id, user.TeamId,
            "MESSAGE_REPLY_SENT", "MessageThread", threadId.ToString(),
            $"MessageId={message.Id}, Mentions={mentionIds.Count}",
            HttpContext.Connection.RemoteIpAddress?.ToString());

        return StatusCode(StatusCodes.Status201Created, new
        {
            id = message.Id,
            threadId,
            unreadCount = await GetUnreadCountsAsync(user.OrganizationId, user.Id)
        });
    }

    [HttpPatch("threads/{threadId:int}/read")]
    public async Task<IActionResult> MarkRead(int threadId)
    {
        var user = await GetCurrentUserAsync();
        if (user == null) return Unauthorized();

        var thread = await _context.MessageThreads.AsNoTracking()
            .FirstOrDefaultAsync(t => t.Id == threadId && t.OrganizationId == user.OrganizationId);
        if (thread == null) return NotFound(new { message = "Mesaj konusu bulunamadı." });

        if (!await CanAccessThreadAsync(thread, user.OrganizationId, user.Id))
        {
            await AuthSecurityService.WriteAuditAsync(
                _context, user.OrganizationId, user.Id, user.TeamId,
                "MESSAGE_UNAUTHORIZED_ACCESS", "MessageThread", threadId.ToString(),
                "Yetkisiz okundu işaretleme denemesi engellendi.",
                HttpContext.Connection.RemoteIpAddress?.ToString());
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Bu işlem için yetkiniz bulunmamaktadır." });
        }

        var part = await _context.MessageParticipants
            .FirstOrDefaultAsync(p => p.OrganizationId == user.OrganizationId && p.ThreadId == threadId && p.UserId == user.Id);
        if (part != null)
        {
            part.IsRead = true;
            part.LastReadAt = DateTime.UtcNow;
            await _context.SaveChangesAsync();
        }

        return Ok(new
        {
            ok = true,
            threadId,
            unreadCount = await GetUnreadCountsAsync(user.OrganizationId, user.Id)
        });
    }
}
