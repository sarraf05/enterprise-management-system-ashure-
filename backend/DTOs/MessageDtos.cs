using System.ComponentModel.DataAnnotations;

namespace Ashure.Backend.DTOs;

public class CreateMessageThreadRequestDto
{
    [Required(ErrorMessage = "Konu başlığı zorunludur.")]
    [MaxLength(200, ErrorMessage = "Konu başlığı en fazla 200 karakter olabilir.")]
    public string Subject { get; set; } = string.Empty;

    [Required(ErrorMessage = "Mesaj içeriği boş olamaz.")]
    [MaxLength(5000, ErrorMessage = "Mesaj içeriği en fazla 5000 karakter olabilir.")]
    public string Body { get; set; } = string.Empty;

    public List<int> ToUserIds { get; set; } = new();
    public List<int> CcUserIds { get; set; } = new();
    public List<int> MentionedUserIds { get; set; } = new();
    public List<int> LinkedWorkItemIds { get; set; } = new();
}

public class ReplyMessageRequestDto
{
    [Required(ErrorMessage = "Yanıt içeriği boş olamaz.")]
    [MaxLength(5000, ErrorMessage = "Mesaj içeriği en fazla 5000 karakter olabilir.")]
    public string Body { get; set; } = string.Empty;

    public List<int> MentionedUserIds { get; set; } = new();
    public List<int> LinkedWorkItemIds { get; set; } = new();
}

public class UnreadMessageCountsDto
{
    public int Inbox { get; set; }
    public int Cc { get; set; }
    public int Total { get; set; }
}

public class MessageParticipantDto
{
    public int UserId { get; set; }
    public string Username { get; set; } = string.Empty;
    public string FullName { get; set; } = string.Empty;
    public string Role { get; set; } = "To";
    public string? TeamName { get; set; }
    public bool IsRead { get; set; }
    public DateTime? LastReadAt { get; set; }
}

public class LinkedWorkItemSummaryDto
{
    public int Id { get; set; }
    public int? TeamId { get; set; }
    public bool IsDeleted { get; set; }
    public string Type { get; set; } = "Task";
    public int SequenceNumber { get; set; }
    public string DisplayCode { get; set; } = string.Empty;
    public string MentionToken { get; set; } = string.Empty;
    public string Title { get; set; } = string.Empty;
    public string Status { get; set; } = "New";
    public string Priority { get; set; } = "Medium";
}

public class MentionedUserSummaryDto
{
    public int Id { get; set; }
    public string Username { get; set; } = string.Empty;
    public string FullName { get; set; } = string.Empty;
}

public class MessageThreadListItemDto
{
    public int Id { get; set; }
    public string Subject { get; set; } = string.Empty;
    public int KeyVersion { get; set; }
    public bool IsEncrypted { get; set; } = true;
    public int CreatedByUserId { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime LastMessageAt { get; set; }
    public string LastSenderName { get; set; } = string.Empty;
    public string LastSenderUsername { get; set; } = string.Empty;
    public int MessageCount { get; set; }
    public bool IsRead { get; set; }
    public int ParticipantCount { get; set; }
    public int ToCount { get; set; }
    public int CcCount { get; set; }
}

public class MessageItemDto
{
    public int Id { get; set; }
    public int ThreadId { get; set; }
    public int SenderId { get; set; }
    public string SenderName { get; set; } = string.Empty;
    public string SenderUsername { get; set; } = string.Empty;
    public string SenderRole { get; set; } = "Member";
    public string Body { get; set; } = string.Empty;
    public int KeyVersion { get; set; }
    public bool IsEncrypted { get; set; } = true;
    public bool DecryptFailed { get; set; }
    public DateTime CreatedAt { get; set; }
    public List<MentionedUserSummaryDto> MentionedUsers { get; set; } = new();
    public List<LinkedWorkItemSummaryDto> LinkedWorkItems { get; set; } = new();
}

public class MessageThreadDetailDto
{
    public int Id { get; set; }
    public string Subject { get; set; } = string.Empty;
    public int KeyVersion { get; set; }
    public bool IsEncrypted { get; set; } = true;
    public int CreatedByUserId { get; set; }
    public string CreatedByName { get; set; } = string.Empty;
    public string CreatedByUsername { get; set; } = string.Empty;
    public DateTime CreatedAt { get; set; }
    public DateTime LastMessageAt { get; set; }
    public List<MessageParticipantDto> ToParticipants { get; set; } = new();
    public List<MessageParticipantDto> CcParticipants { get; set; } = new();
    public List<LinkedWorkItemSummaryDto> LinkedWorkItems { get; set; } = new();
    public List<MessageItemDto> Messages { get; set; } = new();
    public UnreadMessageCountsDto UnreadCount { get; set; } = new();
}
