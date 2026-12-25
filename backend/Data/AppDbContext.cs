using Microsoft.EntityFrameworkCore;
using Ashure.Backend.Models;

namespace Ashure.Backend.Data;

public class AppDbContext : DbContext
{
    public AppDbContext(DbContextOptions<AppDbContext> options) : base(options)
    {
    }

    public DbSet<Organization> Organizations => Set<Organization>();
    public DbSet<Team> Teams => Set<Team>();
    public DbSet<Sprint> Sprints => Set<Sprint>();
    public DbSet<WorkItem> WorkItems => Set<WorkItem>();
    public DbSet<WorkItemComment> WorkItemComments => Set<WorkItemComment>();
    public DbSet<WorkItemActivity> WorkItemActivities => Set<WorkItemActivity>();
    public DbSet<User> Users => Set<User>();
    public DbSet<UserPermission> UserPermissions => Set<UserPermission>();
    public DbSet<RefreshToken> RefreshTokens => Set<RefreshToken>();
    public DbSet<AuditLog> AuditLogs => Set<AuditLog>();
    public DbSet<DailyProgressLog> DailyProgressLogs => Set<DailyProgressLog>();
    public DbSet<Notification> Notifications => Set<Notification>();
    public DbSet<WorkItemDependency> WorkItemDependencies => Set<WorkItemDependency>();
    public DbSet<MessageThread> MessageThreads => Set<MessageThread>();
    public DbSet<MessageParticipant> MessageParticipants => Set<MessageParticipant>();
    public DbSet<Message> Messages => Set<Message>();
    public DbSet<MessageMention> MessageMentions => Set<MessageMention>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        base.OnModelCreating(modelBuilder);

        // 0. Organization Konfigürasyonu
        modelBuilder.Entity<Organization>(entity =>
        {
            entity.HasKey(o => o.Id);
            entity.HasIndex(o => o.Slug).IsUnique();
            entity.Property(o => o.Name).IsRequired().HasMaxLength(160);
            entity.Property(o => o.Slug).IsRequired().HasMaxLength(100);
            entity.Property(o => o.CreatedAt).HasDefaultValueSql("CURRENT_TIMESTAMP");
        });

        // 1. Team Konfigürasyonu
        modelBuilder.Entity<Team>(entity =>
        {
            entity.HasKey(t => t.Id);
            entity.HasIndex(t => t.OrganizationId);
            entity.Property(t => t.Name).IsRequired().HasMaxLength(200);
            entity.Property(t => t.Description).HasMaxLength(1000);
            entity.Property(t => t.IconColor).HasMaxLength(20).HasDefaultValue("#0078D4");
            entity.Property(t => t.CreatedAt).HasDefaultValueSql("CURRENT_TIMESTAMP");
            entity.HasOne(t => t.Organization)
                  .WithMany(o => o.Teams)
                  .HasForeignKey(t => t.OrganizationId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        // 2. Sprint Konfigürasyonu
        modelBuilder.Entity<Sprint>(entity =>
        {
            entity.HasKey(s => s.Id);
            entity.HasIndex(s => new { s.OrganizationId, s.TeamId });
            entity.Property(s => s.Name).IsRequired().HasMaxLength(100);
            entity.Property(s => s.IsActive).HasDefaultValue(true);
            entity.Property(s => s.IsClosed).HasDefaultValue(false);

            entity.HasOne(s => s.Team)
                  .WithMany(t => t.Sprints)
                  .HasForeignKey(s => s.TeamId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        // 3. WorkItem Konfigürasyonu (Self-Referencing Hiyerarşik Yapı)
        modelBuilder.Entity<WorkItem>(entity =>
        {
            entity.HasKey(w => w.Id);
            entity.HasIndex(w => new { w.OrganizationId, w.TeamId, w.Type, w.SequenceNumber }).IsUnique();
            entity.HasIndex(w => new { w.OrganizationId, w.TeamId, w.SprintId, w.Status });
            entity.HasIndex(w => new { w.OrganizationId, w.TeamId, w.AssigneeUserId });
            entity.Property(w => w.SequenceNumber).HasDefaultValue(0);
            entity.Property(w => w.Title).IsRequired().HasMaxLength(300);
            entity.Property(w => w.Type).IsRequired().HasMaxLength(50);
            entity.Property(w => w.Priority).IsRequired().HasMaxLength(20).HasDefaultValue("Medium");
            entity.Property(w => w.Status).IsRequired().HasMaxLength(50).HasDefaultValue("New");
            entity.Property(w => w.CreatedAt).HasDefaultValueSql("CURRENT_TIMESTAMP");

            entity.HasOne(w => w.Team)
                  .WithMany(t => t.WorkItems)
                  .HasForeignKey(w => w.TeamId)
                  .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(w => w.Sprint)
                  .WithMany(s => s.WorkItems)
                  .HasForeignKey(w => w.SprintId)
                  .OnDelete(DeleteBehavior.SetNull);

            entity.HasOne(w => w.Parent)
                  .WithMany(w => w.Children)
                  .HasForeignKey(w => w.ParentId)
                  .OnDelete(DeleteBehavior.Restrict);

            entity.HasOne(w => w.AssigneeUser)
                  .WithMany()
                  .HasForeignKey(w => w.AssigneeUserId)
                  .OnDelete(DeleteBehavior.SetNull);
        });

        // 4. WorkItemComment Konfigürasyonu
        modelBuilder.Entity<WorkItemComment>(entity =>
        {
            entity.HasKey(c => c.Id);
            entity.Property(c => c.AuthorName).IsRequired().HasMaxLength(120).HasDefaultValue("Ekip Üyesi");
            entity.Property(c => c.Content).IsRequired().HasMaxLength(2000);
            entity.Property(c => c.CreatedAt).HasDefaultValueSql("CURRENT_TIMESTAMP");

            entity.HasOne(c => c.WorkItem)
                  .WithMany(w => w.Comments)
                  .HasForeignKey(c => c.WorkItemId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        // 5. WorkItemActivity Konfigürasyonu
        modelBuilder.Entity<WorkItemActivity>(entity =>
        {
            entity.HasKey(a => a.Id);
            entity.Property(a => a.Action).IsRequired().HasMaxLength(50);
            entity.Property(a => a.FieldName).IsRequired().HasMaxLength(50);
            entity.Property(a => a.CreatedAt).HasDefaultValueSql("CURRENT_TIMESTAMP");

            entity.HasOne(a => a.WorkItem)
                  .WithMany(w => w.Activities)
                  .HasForeignKey(a => a.WorkItemId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        // 6. User Konfigürasyonu
        modelBuilder.Entity<User>(entity =>
        {
            entity.HasKey(u => u.Id);
            entity.HasIndex(u => u.OrganizationId);
            entity.HasIndex(u => new { u.OrganizationId, u.TeamId });
            entity.HasIndex(u => u.Username).IsUnique();
            entity.HasIndex(u => u.Email).IsUnique();
            entity.Property(u => u.Role).IsRequired().HasMaxLength(20).HasDefaultValue("Member");
            entity.Property(u => u.DailyLimit).HasDefaultValue(5);
            entity.Property(u => u.CreatedAt).HasDefaultValueSql("CURRENT_TIMESTAMP");

            entity.HasOne(u => u.Organization)
                  .WithMany(o => o.Users)
                  .HasForeignKey(u => u.OrganizationId)
                  .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(u => u.Team)
                  .WithMany()
                  .HasForeignKey(u => u.TeamId)
                  .OnDelete(DeleteBehavior.SetNull);
        });

        // 7. UserPermission Konfigürasyonu
        modelBuilder.Entity<UserPermission>(entity =>
        {
            entity.HasKey(p => p.Id);
            entity.HasIndex(p => p.UserId).IsUnique();
            entity.HasOne(p => p.User)
                  .WithOne(u => u.Permission)
                  .HasForeignKey<UserPermission>(p => p.UserId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        // 8. RefreshToken Konfigürasyonu
        modelBuilder.Entity<RefreshToken>(entity =>
        {
            entity.HasKey(r => r.Id);
            entity.HasIndex(r => r.TokenHash).IsUnique();
            entity.HasOne(r => r.User)
                  .WithMany(u => u.RefreshTokens)
                  .HasForeignKey(r => r.UserId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        // 9. AuditLog Konfigürasyonu
        modelBuilder.Entity<AuditLog>(entity =>
        {
            entity.HasKey(a => a.Id);
            entity.HasIndex(a => new { a.OrganizationId, a.CreatedAt });
            entity.Property(a => a.Action).IsRequired().HasMaxLength(80);
            entity.Property(a => a.CreatedAt).HasDefaultValueSql("CURRENT_TIMESTAMP");
            entity.HasOne(a => a.User)
                  .WithMany()
                  .HasForeignKey(a => a.UserId)
                  .OnDelete(DeleteBehavior.SetNull);
        });

        // 10. DailyProgressLog Konfigürasyonu
        modelBuilder.Entity<DailyProgressLog>(entity =>
        {
            entity.HasKey(d => d.Id);
            entity.HasIndex(d => new { d.OrganizationId, d.UserId, d.Date }).IsUnique();
            entity.Property(d => d.Date).IsRequired().HasMaxLength(10);
            entity.Property(d => d.DailyLimit).HasDefaultValue(5);
            entity.HasOne(d => d.Organization)
                  .WithMany()
                  .HasForeignKey(d => d.OrganizationId)
                  .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(d => d.User)
                  .WithMany()
                  .HasForeignKey(d => d.UserId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        // 11. Notification Konfigürasyonu
        modelBuilder.Entity<Notification>(entity =>
        {
            entity.HasKey(n => n.Id);
            entity.HasIndex(n => new { n.OrganizationId, n.UserId, n.IsRead });
            entity.Property(n => n.Type).IsRequired().HasMaxLength(60);
            entity.Property(n => n.Title).IsRequired().HasMaxLength(180);
            entity.Property(n => n.Message).IsRequired().HasMaxLength(1000);
            entity.Property(n => n.WindowKey).HasMaxLength(160);
            entity.Property(n => n.CreatedAt).HasDefaultValueSql("CURRENT_TIMESTAMP");
            entity.HasOne(n => n.Organization)
                  .WithMany()
                  .HasForeignKey(n => n.OrganizationId)
                  .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(n => n.User)
                  .WithMany()
                  .HasForeignKey(n => n.UserId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        // 12. WorkItemDependency Konfigürasyonu
        modelBuilder.Entity<WorkItemDependency>(entity =>
        {
            entity.HasKey(d => d.Id);
            entity.HasIndex(d => new { d.OrganizationId, d.SourceWorkItemId });
            entity.HasIndex(d => new { d.OrganizationId, d.SourceSprintId });
            entity.HasIndex(d => new { d.OrganizationId, d.TargetTeamId, d.Status });
            entity.Property(d => d.Description).IsRequired().HasMaxLength(1000);
            entity.Property(d => d.Status).IsRequired().HasMaxLength(30).HasDefaultValue("Pending");
            entity.Property(d => d.CreatedAt).HasDefaultValueSql("CURRENT_TIMESTAMP");
            entity.HasOne(d => d.Organization)
                  .WithMany()
                  .HasForeignKey(d => d.OrganizationId)
                  .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(d => d.SourceWorkItem)
                  .WithMany()
                  .HasForeignKey(d => d.SourceWorkItemId)
                  .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(d => d.SourceSprint)
                  .WithMany()
                  .HasForeignKey(d => d.SourceSprintId)
                  .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(d => d.SourceTeam)
                  .WithMany()
                  .HasForeignKey(d => d.SourceTeamId)
                  .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(d => d.TargetTeam)
                  .WithMany()
                  .HasForeignKey(d => d.TargetTeamId)
                  .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(d => d.ResolvedByUser)
                  .WithMany()
                  .HasForeignKey(d => d.ResolvedByUserId)
                  .OnDelete(DeleteBehavior.SetNull);
        });

        // 13. MessageThread Konfigürasyonu
        modelBuilder.Entity<MessageThread>(entity =>
        {
            entity.HasKey(t => t.Id);
            entity.HasIndex(t => new { t.OrganizationId, t.LastMessageAt });
            entity.HasIndex(t => new { t.OrganizationId, t.CreatedByUserId });
            entity.Property(t => t.SubjectCiphertext).IsRequired();
            entity.Property(t => t.SubjectNonce).IsRequired().HasMaxLength(64);
            entity.Property(t => t.SubjectTag).IsRequired().HasMaxLength(64);
            entity.Property(t => t.KeyVersion).HasDefaultValue(1);
            entity.Property(t => t.CreatedAt).HasDefaultValueSql("CURRENT_TIMESTAMP");
            entity.Property(t => t.LastMessageAt).HasDefaultValueSql("CURRENT_TIMESTAMP");
            entity.HasOne(t => t.Organization)
                  .WithMany()
                  .HasForeignKey(t => t.OrganizationId)
                  .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(t => t.CreatedByUser)
                  .WithMany()
                  .HasForeignKey(t => t.CreatedByUserId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        // 14. MessageParticipant Konfigürasyonu
        modelBuilder.Entity<MessageParticipant>(entity =>
        {
            entity.HasKey(p => p.Id);
            entity.HasIndex(p => new { p.OrganizationId, p.ThreadId, p.UserId }).IsUnique();
            entity.HasIndex(p => new { p.OrganizationId, p.UserId, p.IsRead });
            entity.Property(p => p.Role).IsRequired().HasMaxLength(10).HasDefaultValue("To");
            entity.HasOne(p => p.Organization)
                  .WithMany()
                  .HasForeignKey(p => p.OrganizationId)
                  .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(p => p.Thread)
                  .WithMany(t => t.Participants)
                  .HasForeignKey(p => p.ThreadId)
                  .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(p => p.User)
                  .WithMany()
                  .HasForeignKey(p => p.UserId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        // 15. Message Konfigürasyonu
        modelBuilder.Entity<Message>(entity =>
        {
            entity.HasKey(m => m.Id);
            entity.HasIndex(m => new { m.OrganizationId, m.ThreadId, m.CreatedAt });
            entity.Property(m => m.BodyCiphertext).IsRequired();
            entity.Property(m => m.BodyNonce).IsRequired().HasMaxLength(64);
            entity.Property(m => m.BodyTag).IsRequired().HasMaxLength(64);
            entity.Property(m => m.KeyVersion).HasDefaultValue(1);
            entity.Property(m => m.CreatedAt).HasDefaultValueSql("CURRENT_TIMESTAMP");
            entity.HasOne(m => m.Organization)
                  .WithMany()
                  .HasForeignKey(m => m.OrganizationId)
                  .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(m => m.Thread)
                  .WithMany(t => t.Messages)
                  .HasForeignKey(m => m.ThreadId)
                  .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(m => m.Sender)
                  .WithMany()
                  .HasForeignKey(m => m.SenderId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        // 16. MessageMention Konfigürasyonu
        modelBuilder.Entity<MessageMention>(entity =>
        {
            entity.HasKey(mm => mm.Id);
            entity.HasIndex(mm => new { mm.OrganizationId, mm.MessageId });
            entity.HasIndex(mm => new { mm.OrganizationId, mm.LinkedWorkItemId });
            entity.HasOne(mm => mm.Organization)
                  .WithMany()
                  .HasForeignKey(mm => mm.OrganizationId)
                  .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(mm => mm.Message)
                  .WithMany(m => m.Mentions)
                  .HasForeignKey(mm => mm.MessageId)
                  .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(mm => mm.MentionedUser)
                  .WithMany()
                  .HasForeignKey(mm => mm.MentionedUserId)
                  .OnDelete(DeleteBehavior.SetNull);
            entity.HasOne(mm => mm.LinkedWorkItem)
                  .WithMany()
                  .HasForeignKey(mm => mm.LinkedWorkItemId)
                  .OnDelete(DeleteBehavior.SetNull);
        });
    }
}
