namespace Ashure.Backend.Models;

public class MessageThread
{
    public int Id { get; set; }
    public int OrganizationId { get; set; }
    public Organization? Organization { get; set; }

    public string SubjectCiphertext { get; set; } = string.Empty;
    public string SubjectNonce { get; set; } = string.Empty;
    public string SubjectTag { get; set; } = string.Empty;
    public int KeyVersion { get; set; } = 1;

    public int CreatedByUserId { get; set; }
    public User? CreatedByUser { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime LastMessageAt { get; set; } = DateTime.UtcNow;

    public ICollection<MessageParticipant> Participants { get; set; } = new List<MessageParticipant>();
    public ICollection<Message> Messages { get; set; } = new List<Message>();
}

public class MessageParticipant
{
    public int Id { get; set; }
    public int OrganizationId { get; set; }
    public Organization? Organization { get; set; }

    public int ThreadId { get; set; }
    public MessageThread? Thread { get; set; }

    public int UserId { get; set; }
    public User? User { get; set; }

    /// <summary>To | Cc</summary>
    public string Role { get; set; } = "To";
    public bool IsRead { get; set; }
    public DateTime? LastReadAt { get; set; }
}

public class Message
{
    public int Id { get; set; }
    public int OrganizationId { get; set; }
    public Organization? Organization { get; set; }

    public int ThreadId { get; set; }
    public MessageThread? Thread { get; set; }

    public int SenderId { get; set; }
    public User? Sender { get; set; }

    public string BodyCiphertext { get; set; } = string.Empty;
    public string BodyNonce { get; set; } = string.Empty;
    public string BodyTag { get; set; } = string.Empty;
    public int KeyVersion { get; set; } = 1;

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    public ICollection<MessageMention> Mentions { get; set; } = new List<MessageMention>();
}

public class MessageMention
{
    public int Id { get; set; }
    public int OrganizationId { get; set; }
    public Organization? Organization { get; set; }

    public int MessageId { get; set; }
    public Message? Message { get; set; }

    public int? MentionedUserId { get; set; }
    public User? MentionedUser { get; set; }

    public int? LinkedWorkItemId { get; set; }
    public WorkItem? LinkedWorkItem { get; set; }
}
