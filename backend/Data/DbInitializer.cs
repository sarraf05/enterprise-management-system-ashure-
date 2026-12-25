using Microsoft.EntityFrameworkCore;
using Ashure.Backend.Models;

namespace Ashure.Backend.Data;

public static class DbInitializer
{
    public static void Initialize(AppDbContext context)
    {
        context.Database.EnsureCreated();

        // Mevcut SQLite veritabanları için güvenli (idempotent) şema güncellemeleri
        using (var connection = context.Database.GetDbConnection())
        {
            connection.Open();
            // Helper: Kolon yoksa güvenli şekilde ekle
            static bool HasColumn(System.Data.Common.DbConnection conn, string table, string column)
            {
                using var cmd = conn.CreateCommand();
                cmd.CommandText = $"PRAGMA table_info(\"{table}\");";
                using var reader = cmd.ExecuteReader();
                while (reader.Read())
                {
                    if (string.Equals(reader.GetString(1), column, StringComparison.OrdinalIgnoreCase))
                        return true;
                }
                return false;
            }

            static void EnsureColumn(System.Data.Common.DbConnection conn, string table, string column, string definition)
            {
                if (!HasColumn(conn, table, column))
                {
                    using var alterCmd = conn.CreateCommand();
                    alterCmd.CommandText = $"ALTER TABLE \"{table}\" ADD COLUMN \"{column}\" {definition};";
                    alterCmd.ExecuteNonQuery();
                }
            }

            // 1) Organizations tablosunu önce oluştur
            using (var orgCmd = connection.CreateCommand())
            {
                orgCmd.CommandText = @"
                    CREATE TABLE IF NOT EXISTS ""Organizations"" (
                        ""Id"" INTEGER NOT NULL CONSTRAINT ""PK_Organizations"" PRIMARY KEY AUTOINCREMENT,
                        ""Name"" TEXT NOT NULL,
                        ""Slug"" TEXT NOT NULL UNIQUE,
                        ""CreatedAt"" TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP)
                    );";
                orgCmd.ExecuteNonQuery();
            }

            EnsureColumn(connection, "WorkItems", "Priority", "TEXT NOT NULL DEFAULT 'Medium'");

            using (var tablesCmd = connection.CreateCommand())
            {
                tablesCmd.CommandText = @"
                    CREATE TABLE IF NOT EXISTS ""WorkItemComments"" (
                        ""Id"" INTEGER NOT NULL CONSTRAINT ""PK_WorkItemComments"" PRIMARY KEY AUTOINCREMENT,
                        ""WorkItemId"" INTEGER NOT NULL,
                        ""AuthorName"" TEXT NOT NULL DEFAULT 'Ekip Üyesi',
                        ""Content"" TEXT NOT NULL,
                        ""CreatedAt"" TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP),
                        CONSTRAINT ""FK_WorkItemComments_WorkItems_WorkItemId"" FOREIGN KEY (""WorkItemId"") REFERENCES ""WorkItems"" (""Id"") ON DELETE CASCADE
                    );
                    CREATE TABLE IF NOT EXISTS ""WorkItemActivities"" (
                        ""Id"" INTEGER NOT NULL CONSTRAINT ""PK_WorkItemActivities"" PRIMARY KEY AUTOINCREMENT,
                        ""WorkItemId"" INTEGER NOT NULL,
                        ""Action"" TEXT NOT NULL,
                        ""FieldName"" TEXT NOT NULL,
                        ""OldValue"" TEXT NULL,
                        ""NewValue"" TEXT NULL,
                        ""CreatedAt"" TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP),
                        CONSTRAINT ""FK_WorkItemActivities_WorkItems_WorkItemId"" FOREIGN KEY (""WorkItemId"") REFERENCES ""WorkItems"" (""Id"") ON DELETE CASCADE
                    );
                    CREATE TABLE IF NOT EXISTS ""Users"" (
                        ""Id"" INTEGER NOT NULL CONSTRAINT ""PK_Users"" PRIMARY KEY AUTOINCREMENT,
                        ""OrganizationId"" INTEGER NOT NULL DEFAULT 1,
                        ""TeamId"" INTEGER NULL,
                        ""Username"" TEXT NOT NULL UNIQUE,
                        ""Email"" TEXT NOT NULL UNIQUE,
                        ""FullName"" TEXT NOT NULL,
                        ""PasswordHash"" TEXT NOT NULL,
                        ""Role"" TEXT NOT NULL DEFAULT 'Member',
                        ""IsActive"" INTEGER NOT NULL DEFAULT 1,
                        ""MustChangePassword"" INTEGER NOT NULL DEFAULT 1,
                        ""FailedLoginAttempts"" INTEGER NOT NULL DEFAULT 0,
                        ""LockoutEnd"" TEXT NULL,
                        ""CreatedAt"" TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP),
                        CONSTRAINT ""FK_Users_Organizations_OrganizationId"" FOREIGN KEY (""OrganizationId"") REFERENCES ""Organizations"" (""Id"") ON DELETE CASCADE,
                        CONSTRAINT ""FK_Users_Teams_TeamId"" FOREIGN KEY (""TeamId"") REFERENCES ""Teams"" (""Id"") ON DELETE SET NULL
                    );
                    CREATE TABLE IF NOT EXISTS ""UserPermissions"" (
                        ""Id"" INTEGER NOT NULL CONSTRAINT ""PK_UserPermissions"" PRIMARY KEY AUTOINCREMENT,
                        ""UserId"" INTEGER NOT NULL UNIQUE,
                        ""CanCreateEpic"" INTEGER NOT NULL DEFAULT 0,
                        ""CanCreateFeature"" INTEGER NOT NULL DEFAULT 0,
                        ""CanCreateUserStory"" INTEGER NOT NULL DEFAULT 0,
                        ""CanCreateSprint"" INTEGER NOT NULL DEFAULT 0,
                        ""CanManageDependencies"" INTEGER NOT NULL DEFAULT 0,
                        CONSTRAINT ""FK_UserPermissions_Users_UserId"" FOREIGN KEY (""UserId"") REFERENCES ""Users"" (""Id"") ON DELETE CASCADE
                    );
                    CREATE TABLE IF NOT EXISTS ""RefreshTokens"" (
                        ""Id"" INTEGER NOT NULL CONSTRAINT ""PK_RefreshTokens"" PRIMARY KEY AUTOINCREMENT,
                        ""UserId"" INTEGER NOT NULL,
                        ""TokenHash"" TEXT NOT NULL UNIQUE,
                        ""ExpiresAt"" TEXT NOT NULL,
                        ""RevokedAt"" TEXT NULL,
                        ""CreatedAt"" TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP),
                        CONSTRAINT ""FK_RefreshTokens_Users_UserId"" FOREIGN KEY (""UserId"") REFERENCES ""Users"" (""Id"") ON DELETE CASCADE
                    );
                    CREATE TABLE IF NOT EXISTS ""AuditLogs"" (
                        ""Id"" INTEGER NOT NULL CONSTRAINT ""PK_AuditLogs"" PRIMARY KEY AUTOINCREMENT,
                        ""OrganizationId"" INTEGER NULL,
                        ""UserId"" INTEGER NULL,
                        ""TeamId"" INTEGER NULL,
                        ""Action"" TEXT NOT NULL,
                        ""TargetType"" TEXT NULL,
                        ""TargetId"" TEXT NULL,
                        ""Details"" TEXT NULL,
                        ""IpAddress"" TEXT NULL,
                        ""CreatedAt"" TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP),
                        CONSTRAINT ""FK_AuditLogs_Organizations_OrganizationId"" FOREIGN KEY (""OrganizationId"") REFERENCES ""Organizations"" (""Id"") ON DELETE SET NULL,
                        CONSTRAINT ""FK_AuditLogs_Users_UserId"" FOREIGN KEY (""UserId"") REFERENCES ""Users"" (""Id"") ON DELETE SET NULL
                    );";
                tablesCmd.ExecuteNonQuery();
            }

            // 2) Mevcut tablolara OrganizationId kolonunu index oluşturmadan önce ekle
            EnsureColumn(connection, "Teams", "OrganizationId", "INTEGER NOT NULL DEFAULT 1");
            EnsureColumn(connection, "Sprints", "OrganizationId", "INTEGER NOT NULL DEFAULT 1");
            EnsureColumn(connection, "WorkItems", "OrganizationId", "INTEGER NOT NULL DEFAULT 1");
            EnsureColumn(connection, "WorkItems", "SequenceNumber", "INTEGER NOT NULL DEFAULT 0");
            EnsureColumn(connection, "WorkItems", "AssigneeUserId", "INTEGER NULL");
            EnsureColumn(connection, "Users", "OrganizationId", "INTEGER NOT NULL DEFAULT 1");
            EnsureColumn(connection, "Users", "DailyLimit", "INTEGER NOT NULL DEFAULT 5");
            EnsureColumn(connection, "AuditLogs", "OrganizationId", "INTEGER NULL");

            using (var step42Cmd = connection.CreateCommand())
            {
                step42Cmd.CommandText = @"
                    CREATE TABLE IF NOT EXISTS ""DailyProgressLogs"" (
                        ""Id"" INTEGER NOT NULL CONSTRAINT ""PK_DailyProgressLogs"" PRIMARY KEY AUTOINCREMENT,
                        ""OrganizationId"" INTEGER NOT NULL DEFAULT 1,
                        ""UserId"" INTEGER NOT NULL,
                        ""Date"" TEXT NOT NULL,
                        ""CompletedPoints"" INTEGER NOT NULL DEFAULT 0,
                        ""DailyLimit"" INTEGER NOT NULL DEFAULT 5,
                        ""IsBelowLimit"" INTEGER NOT NULL DEFAULT 0,
                        UNIQUE(""OrganizationId"", ""UserId"", ""Date""),
                        CONSTRAINT ""FK_DailyProgressLogs_Organizations_OrganizationId"" FOREIGN KEY (""OrganizationId"") REFERENCES ""Organizations"" (""Id"") ON DELETE CASCADE,
                        CONSTRAINT ""FK_DailyProgressLogs_Users_UserId"" FOREIGN KEY (""UserId"") REFERENCES ""Users"" (""Id"") ON DELETE CASCADE
                    );
                    CREATE TABLE IF NOT EXISTS ""Notifications"" (
                        ""Id"" INTEGER NOT NULL CONSTRAINT ""PK_Notifications"" PRIMARY KEY AUTOINCREMENT,
                        ""OrganizationId"" INTEGER NOT NULL DEFAULT 1,
                        ""UserId"" INTEGER NOT NULL,
                        ""Type"" TEXT NOT NULL,
                        ""Title"" TEXT NOT NULL,
                        ""Message"" TEXT NOT NULL,
                        ""RelatedWorkItemId"" INTEGER NULL,
                        ""WindowKey"" TEXT NULL,
                        ""IsRead"" INTEGER NOT NULL DEFAULT 0,
                        ""CreatedAt"" TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP),
                        CONSTRAINT ""FK_Notifications_Organizations_OrganizationId"" FOREIGN KEY (""OrganizationId"") REFERENCES ""Organizations"" (""Id"") ON DELETE CASCADE,
                        CONSTRAINT ""FK_Notifications_Users_UserId"" FOREIGN KEY (""UserId"") REFERENCES ""Users"" (""Id"") ON DELETE CASCADE
                    );
                    CREATE TABLE IF NOT EXISTS ""WorkItemDependencies"" (
                        ""Id"" INTEGER NOT NULL CONSTRAINT ""PK_WorkItemDependencies"" PRIMARY KEY AUTOINCREMENT,
                        ""OrganizationId"" INTEGER NOT NULL DEFAULT 1,
                        ""SourceWorkItemId"" INTEGER NULL,
                        ""SourceSprintId"" INTEGER NULL,
                        ""SourceTeamId"" INTEGER NOT NULL,
                        ""TargetTeamId"" INTEGER NOT NULL,
                        ""Description"" TEXT NOT NULL,
                        ""Status"" TEXT NOT NULL DEFAULT 'Pending',
                        ""ResolvedByUserId"" INTEGER NULL,
                        ""ResolvedAt"" TEXT NULL,
                        ""CreatedAt"" TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP),
                        CONSTRAINT ""FK_WorkItemDependencies_Organizations_OrganizationId"" FOREIGN KEY (""OrganizationId"") REFERENCES ""Organizations"" (""Id"") ON DELETE CASCADE,
                        CONSTRAINT ""FK_WorkItemDependencies_WorkItems_SourceWorkItemId"" FOREIGN KEY (""SourceWorkItemId"") REFERENCES ""WorkItems"" (""Id"") ON DELETE CASCADE,
                        CONSTRAINT ""FK_WorkItemDependencies_Sprints_SourceSprintId"" FOREIGN KEY (""SourceSprintId"") REFERENCES ""Sprints"" (""Id"") ON DELETE CASCADE,
                        CONSTRAINT ""FK_WorkItemDependencies_Teams_SourceTeamId"" FOREIGN KEY (""SourceTeamId"") REFERENCES ""Teams"" (""Id"") ON DELETE CASCADE,
                        CONSTRAINT ""FK_WorkItemDependencies_Teams_TargetTeamId"" FOREIGN KEY (""TargetTeamId"") REFERENCES ""Teams"" (""Id"") ON DELETE CASCADE,
                        CONSTRAINT ""FK_WorkItemDependencies_Users_ResolvedByUserId"" FOREIGN KEY (""ResolvedByUserId"") REFERENCES ""Users"" (""Id"") ON DELETE SET NULL
                    );";
                step42Cmd.ExecuteNonQuery();
            }

            using (var step43Cmd = connection.CreateCommand())
            {
                step43Cmd.CommandText = @"
                    CREATE TABLE IF NOT EXISTS ""MessageThreads"" (
                        ""Id"" INTEGER NOT NULL CONSTRAINT ""PK_MessageThreads"" PRIMARY KEY AUTOINCREMENT,
                        ""OrganizationId"" INTEGER NOT NULL,
                        ""SubjectCiphertext"" TEXT NOT NULL,
                        ""SubjectNonce"" TEXT NOT NULL,
                        ""SubjectTag"" TEXT NOT NULL,
                        ""KeyVersion"" INTEGER NOT NULL DEFAULT 1,
                        ""CreatedByUserId"" INTEGER NOT NULL,
                        ""CreatedAt"" TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP),
                        ""LastMessageAt"" TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP),
                        CONSTRAINT ""FK_MessageThreads_Organizations_OrganizationId"" FOREIGN KEY (""OrganizationId"") REFERENCES ""Organizations"" (""Id"") ON DELETE CASCADE,
                        CONSTRAINT ""FK_MessageThreads_Users_CreatedByUserId"" FOREIGN KEY (""CreatedByUserId"") REFERENCES ""Users"" (""Id"") ON DELETE CASCADE
                    );
                    CREATE INDEX IF NOT EXISTS ""IX_MessageThreads_Org_LastMessage"" ON ""MessageThreads"" (""OrganizationId"", ""LastMessageAt"" DESC);
                    CREATE INDEX IF NOT EXISTS ""IX_MessageThreads_Org_CreatedBy"" ON ""MessageThreads"" (""OrganizationId"", ""CreatedByUserId"");
                    CREATE TABLE IF NOT EXISTS ""MessageParticipants"" (
                        ""Id"" INTEGER NOT NULL CONSTRAINT ""PK_MessageParticipants"" PRIMARY KEY AUTOINCREMENT,
                        ""OrganizationId"" INTEGER NOT NULL,
                        ""ThreadId"" INTEGER NOT NULL,
                        ""UserId"" INTEGER NOT NULL,
                        ""Role"" TEXT NOT NULL DEFAULT 'To',
                        ""IsRead"" INTEGER NOT NULL DEFAULT 0,
                        ""LastReadAt"" TEXT NULL,
                        CONSTRAINT ""FK_MessageParticipants_Organizations_OrganizationId"" FOREIGN KEY (""OrganizationId"") REFERENCES ""Organizations"" (""Id"") ON DELETE CASCADE,
                        CONSTRAINT ""FK_MessageParticipants_Threads_ThreadId"" FOREIGN KEY (""ThreadId"") REFERENCES ""MessageThreads"" (""Id"") ON DELETE CASCADE,
                        CONSTRAINT ""FK_MessageParticipants_Users_UserId"" FOREIGN KEY (""UserId"") REFERENCES ""Users"" (""Id"") ON DELETE CASCADE
                    );
                    CREATE UNIQUE INDEX IF NOT EXISTS ""IX_MessageParticipants_Org_Thread_User"" ON ""MessageParticipants"" (""OrganizationId"", ""ThreadId"", ""UserId"");
                    CREATE INDEX IF NOT EXISTS ""IX_MessageParticipants_Org_User_Read"" ON ""MessageParticipants"" (""OrganizationId"", ""UserId"", ""IsRead"");
                    CREATE TABLE IF NOT EXISTS ""Messages"" (
                        ""Id"" INTEGER NOT NULL CONSTRAINT ""PK_Messages"" PRIMARY KEY AUTOINCREMENT,
                        ""OrganizationId"" INTEGER NOT NULL,
                        ""ThreadId"" INTEGER NOT NULL,
                        ""SenderId"" INTEGER NOT NULL,
                        ""BodyCiphertext"" TEXT NOT NULL,
                        ""BodyNonce"" TEXT NOT NULL,
                        ""BodyTag"" TEXT NOT NULL,
                        ""KeyVersion"" INTEGER NOT NULL DEFAULT 1,
                        ""CreatedAt"" TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP),
                        CONSTRAINT ""FK_Messages_Organizations_OrganizationId"" FOREIGN KEY (""OrganizationId"") REFERENCES ""Organizations"" (""Id"") ON DELETE CASCADE,
                        CONSTRAINT ""FK_Messages_Threads_ThreadId"" FOREIGN KEY (""ThreadId"") REFERENCES ""MessageThreads"" (""Id"") ON DELETE CASCADE,
                        CONSTRAINT ""FK_Messages_Users_SenderId"" FOREIGN KEY (""SenderId"") REFERENCES ""Users"" (""Id"") ON DELETE CASCADE
                    );
                    CREATE INDEX IF NOT EXISTS ""IX_Messages_Org_Thread_Created"" ON ""Messages"" (""OrganizationId"", ""ThreadId"", ""CreatedAt"");
                    CREATE TABLE IF NOT EXISTS ""MessageMentions"" (
                        ""Id"" INTEGER NOT NULL CONSTRAINT ""PK_MessageMentions"" PRIMARY KEY AUTOINCREMENT,
                        ""OrganizationId"" INTEGER NOT NULL,
                        ""MessageId"" INTEGER NOT NULL,
                        ""MentionedUserId"" INTEGER NULL,
                        ""LinkedWorkItemId"" INTEGER NULL,
                        CONSTRAINT ""FK_MessageMentions_Organizations_OrganizationId"" FOREIGN KEY (""OrganizationId"") REFERENCES ""Organizations"" (""Id"") ON DELETE CASCADE,
                        CONSTRAINT ""FK_MessageMentions_Messages_MessageId"" FOREIGN KEY (""MessageId"") REFERENCES ""Messages"" (""Id"") ON DELETE CASCADE,
                        CONSTRAINT ""FK_MessageMentions_Users_MentionedUserId"" FOREIGN KEY (""MentionedUserId"") REFERENCES ""Users"" (""Id"") ON DELETE SET NULL,
                        CONSTRAINT ""FK_MessageMentions_WorkItems_LinkedWorkItemId"" FOREIGN KEY (""LinkedWorkItemId"") REFERENCES ""WorkItems"" (""Id"") ON DELETE SET NULL
                    );
                    CREATE INDEX IF NOT EXISTS ""IX_MessageMentions_Org_Message"" ON ""MessageMentions"" (""OrganizationId"", ""MessageId"");
                    CREATE INDEX IF NOT EXISTS ""IX_MessageMentions_Org_WorkItem"" ON ""MessageMentions"" (""OrganizationId"", ""LinkedWorkItemId"");";
                step43Cmd.ExecuteNonQuery();
            }

            EnsureColumn(connection, "Notifications", "WindowKey", "TEXT NULL");
            EnsureColumn(connection, "WorkItemDependencies", "SourceSprintId", "INTEGER NULL");

            // 3) Varsayılan organizasyon oluştur (yoksa) ve eski kayıtları ilişkilendir
            long defaultOrgId;
            using (var checkOrg = connection.CreateCommand())
            {
                checkOrg.CommandText = "SELECT \"Id\" FROM \"Organizations\" ORDER BY \"Id\" ASC LIMIT 1;";
                var scalar = checkOrg.ExecuteScalar();
                if (scalar == null || scalar == DBNull.Value)
                {
                    using var insertOrg = connection.CreateCommand();
                    insertOrg.CommandText = "INSERT INTO \"Organizations\" (\"Name\", \"Slug\", \"CreatedAt\") VALUES ('Varsayılan Organizasyon', 'varsayilan-organizasyon', CURRENT_TIMESTAMP); SELECT last_insert_rowid();";
                    defaultOrgId = Convert.ToInt64(insertOrg.ExecuteScalar());
                }
                else
                {
                    defaultOrgId = Convert.ToInt64(scalar);
                }
            }

            using (var backfillCmd = connection.CreateCommand())
            {
                backfillCmd.CommandText = $@"
                    UPDATE ""Teams"" SET ""OrganizationId"" = {defaultOrgId} WHERE ""OrganizationId"" IS NULL OR ""OrganizationId"" <= 0;
                    UPDATE ""Sprints"" SET ""OrganizationId"" = {defaultOrgId} WHERE ""OrganizationId"" IS NULL OR ""OrganizationId"" <= 0;
                    UPDATE ""WorkItems"" SET ""OrganizationId"" = {defaultOrgId} WHERE ""OrganizationId"" IS NULL OR ""OrganizationId"" <= 0;
                    UPDATE ""Users"" SET ""OrganizationId"" = {defaultOrgId} WHERE ""OrganizationId"" IS NULL OR ""OrganizationId"" <= 0;
                    UPDATE ""AuditLogs"" SET ""OrganizationId"" = {defaultOrgId} WHERE ""OrganizationId"" IS NULL AND ""UserId"" IS NOT NULL;
                    CREATE INDEX IF NOT EXISTS ""IX_Teams_OrganizationId"" ON ""Teams"" (""OrganizationId"");
                    CREATE INDEX IF NOT EXISTS ""IX_Sprints_OrganizationId"" ON ""Sprints"" (""OrganizationId"");
                    CREATE INDEX IF NOT EXISTS ""IX_WorkItems_OrganizationId"" ON ""WorkItems"" (""OrganizationId"");
                    CREATE INDEX IF NOT EXISTS ""IX_Users_OrganizationId"" ON ""Users"" (""OrganizationId"");
                    CREATE INDEX IF NOT EXISTS ""IX_AuditLogs_OrganizationId"" ON ""AuditLogs"" (""OrganizationId"");
                    CREATE INDEX IF NOT EXISTS ""IX_DailyProgressLogs_Org_User_Date"" ON ""DailyProgressLogs"" (""OrganizationId"", ""UserId"", ""Date"");
                    CREATE INDEX IF NOT EXISTS ""IX_Notifications_Org_User_Read"" ON ""Notifications"" (""OrganizationId"", ""UserId"", ""IsRead"");
                    CREATE INDEX IF NOT EXISTS ""IX_Dependencies_Org_Source"" ON ""WorkItemDependencies"" (""OrganizationId"", ""SourceWorkItemId"");
                    CREATE INDEX IF NOT EXISTS ""IX_Dependencies_Org_SourceSprint"" ON ""WorkItemDependencies"" (""OrganizationId"", ""SourceSprintId"");
                    CREATE INDEX IF NOT EXISTS ""IX_Dependencies_Org_Target"" ON ""WorkItemDependencies"" (""OrganizationId"", ""TargetTeamId"", ""Status"");";
                backfillCmd.ExecuteNonQuery();
            }

            // Tür bazlı sıralı SequenceNumber backfill + unique index
            var seqToUpdate = new List<(int Id, int Seq)>();
            using (var readItems = connection.CreateCommand())
            {
                readItems.CommandText = "SELECT \"Id\", \"OrganizationId\", \"TeamId\", \"Type\", \"SequenceNumber\" FROM \"WorkItems\" ORDER BY \"OrganizationId\", \"TeamId\", \"Type\", \"CreatedAt\", \"Id\";";
                using var reader = readItems.ExecuteReader();
                var counters = new Dictionary<string, int>();
                while (reader.Read())
                {
                    var itemId = reader.GetInt32(0);
                    var key = $"{reader.GetInt32(1)}:{reader.GetInt32(2)}:{reader.GetString(3)}";
                    counters.TryGetValue(key, out var cur);
                    var next = cur + 1;
                    counters[key] = next;
                    if (reader.GetInt32(4) <= 0)
                        seqToUpdate.Add((itemId, next));
                }
            }
            foreach (var (itemId, seq) in seqToUpdate)
            {
                using var upd = connection.CreateCommand();
                upd.CommandText = "UPDATE \"WorkItems\" SET \"SequenceNumber\" = @seq WHERE \"Id\" = @id;";
                var pSeq = upd.CreateParameter(); pSeq.ParameterName = "@seq"; pSeq.Value = seq; upd.Parameters.Add(pSeq);
                var pId = upd.CreateParameter(); pId.ParameterName = "@id"; pId.Value = itemId; upd.Parameters.Add(pId);
                upd.ExecuteNonQuery();
            }
            using (var idxCmd = connection.CreateCommand())
            {
                idxCmd.CommandText = "CREATE UNIQUE INDEX IF NOT EXISTS \"IX_WorkItems_Org_Team_Type_Seq\" ON \"WorkItems\" (\"OrganizationId\", \"TeamId\", \"Type\", \"SequenceNumber\");";
                idxCmd.ExecuteNonQuery();
            }
        }

        var defaultOrg = context.Organizations.OrderBy(o => o.Id).FirstOrDefault();
        if (defaultOrg == null)
        {
            defaultOrg = new Organization
            {
                Name = "Varsayılan Organizasyon",
                Slug = "varsayilan-organizasyon",
                CreatedAt = DateTime.UtcNow
            };
            context.Organizations.Add(defaultOrg);
            context.SaveChanges();
        }

        // 1. Ekipleri Ekle (Yoksa)
        if (!context.Teams.Any())
        {
            var seedTeams = new List<Team>
            {
                new Team
                {
                    OrganizationId = defaultOrg.Id,
                    Name = "Core Yazılım Ekibi",
                    Description = "Şirketin ana yazılım geliştirme süreçlerini yöneten ve ürün altyapısını inşa eden çekirdek ekip.",
                    IconColor = "#0078D4", // Azure Mavisi
                    CreatedAt = DateTime.UtcNow
                },
                new Team
                {
                    OrganizationId = defaultOrg.Id,
                    Name = "Ürün ve Arayüz Tasarımı",
                    Description = "Kullanıcı deneyimi (UX) ve arayüz tasarımı (UI) süreçlerini yürüten ekip.",
                    IconColor = "#8661C5", // Kurumsal Mor
                    CreatedAt = DateTime.UtcNow
                },
                new Team
                {
                    OrganizationId = defaultOrg.Id,
                    Name = "Veri Bilimi ve Yapay Zeka",
                    Description = "Veri analizi, makine öğrenimi modelleri ve yapay zeka çözümleri geliştiren ekip.",
                    IconColor = "#107C10", // Zümrüt Yeşili
                    CreatedAt = DateTime.UtcNow
                },
                new Team
                {
                    OrganizationId = defaultOrg.Id,
                    Name = "Bulut ve Altyapı Yönetimi",
                    Description = "Sunucu, ağ ve bulut altyapısının kurulumu, izlenmesi ve optimizasyonundan sorumlu ekip.",
                    IconColor = "#D83B01", // Canlı Turuncu
                    CreatedAt = DateTime.UtcNow
                }
            };

            context.Teams.AddRange(seedTeams);
            context.SaveChanges();
        }

        // 2. İlk Ekip ("Core Yazılım Ekibi") İçin Örnek Sprint ve Hiyerarşik WorkItem Verilerini Ekle
        var defaultTeam = context.Teams.Where(t => t.OrganizationId == defaultOrg.Id).OrderBy(t => t.Id).FirstOrDefault();
        if (defaultTeam != null && !context.Sprints.Any(s => s.TeamId == defaultTeam.Id && s.OrganizationId == defaultOrg.Id))
        {
            // Aktif Sprint 1
            var sprint1 = new Sprint
            {
                OrganizationId = defaultOrg.Id,
                TeamId = defaultTeam.Id,
                Name = "Sprint 1",
                StartDate = DateTime.UtcNow,
                EndDate = DateTime.UtcNow.AddDays(14),
                IsActive = true
            };
            context.Sprints.Add(sprint1);
            context.SaveChanges();

            // 1 Adet Epic
            var epic = new WorkItem
            {
                OrganizationId = defaultOrg.Id,
                TeamId = defaultTeam.Id,
                SprintId = sprint1.Id,
                ParentId = null,
                Type = "Epic",
                Title = "E-Ticaret Platform Modernizasyonu",
                Description = "Şirketin ana satış ve ödeme mimarisinin mikroservis altyapısına taşınması ve kullanıcı deneyiminin yenilenmesi.",
                Status = "Undone",
                CreatedAt = DateTime.UtcNow
            };
            context.WorkItems.Add(epic);
            context.SaveChanges();

            // Epic altında 1 Adet Feature
            var feature = new WorkItem
            {
                OrganizationId = defaultOrg.Id,
                TeamId = defaultTeam.Id,
                SprintId = sprint1.Id,
                ParentId = epic.Id,
                Type = "Feature",
                Title = "Ödeme ve Sipariş Yönetimi Entegrasyonu",
                Description = "Kredi kartı, 3D Secure güvenli ödeme ve sipariş faturası oluşturma süreçlerinin uçtan uca yönetimi.",
                Status = "Undone",
                CreatedAt = DateTime.UtcNow
            };
            context.WorkItems.Add(feature);
            context.SaveChanges();

            // Feature altında 2 Adet User Story
            var userStory1 = new WorkItem
            {
                OrganizationId = defaultOrg.Id,
                TeamId = defaultTeam.Id,
                SprintId = sprint1.Id,
                ParentId = feature.Id,
                Type = "UserStory",
                Title = "Kredi Kartı ile 3D Secure Ödeme Akışı",
                Description = "Bir müşteri olarak, siparişimi güvenle tamamlayabilmek için kredi kartı bilgilerimi girip 3D SMS şifresiyle ödeme yapabilmek istiyorum.",
                ExternalDependency = "İyzico / Banka Sanal POS API Gateway bağlantısı ve API anahtarları gerekiyor.",
                Status = "Undone",
                CreatedAt = DateTime.UtcNow
            };

            var userStory2 = new WorkItem
            {
                OrganizationId = defaultOrg.Id,
                TeamId = defaultTeam.Id,
                SprintId = sprint1.Id,
                ParentId = feature.Id,
                Type = "UserStory",
                Title = "Sipariş Özeti ve E-Fatura Bilgileri Ekranı",
                Description = "Bir müşteri olarak, ödemem tamamlandıktan sonra sipariş detaylarımı görüp e-arşiv faturamı indirebilmek istiyorum.",
                ExternalDependency = "Muhasebe mikroservisinin fatura şablonu API sözleşmesi bekleniyor.",
                Status = "Blocked",
                CreatedAt = DateTime.UtcNow
            };

            context.WorkItems.AddRange(userStory1, userStory2);
            context.SaveChanges();

            // User Story 1 altında 2 Adet Task
            var task1 = new WorkItem
            {
                OrganizationId = defaultOrg.Id,
                TeamId = defaultTeam.Id,
                SprintId = sprint1.Id,
                ParentId = userStory1.Id,
                Type = "Task",
                Title = "Banka API İstemcisinin Yazılması ve Hata Yönetimi",
                Description = "Sanal POS entegrasyonu için HTTP istemcisi ve hata kodları eşleme katmanının kodlanması.",
                AcceptanceCriteria = "İstek zaman aşımı 5 saniye olmalı ve hata durumunda 3 kez yeniden denenmeli (Retry Policy).",
                Status = "Testing",
                CreatedAt = DateTime.UtcNow
            };

            var task2 = new WorkItem
            {
                OrganizationId = defaultOrg.Id,
                TeamId = defaultTeam.Id,
                SprintId = sprint1.Id,
                ParentId = userStory1.Id,
                Type = "Task",
                Title = "3D Secure Callback Uç Noktasının Güvenliği",
                Description = "Bankadan dönen POST isteğindeki imza ve hash değerinin doğrulanması.",
                AcceptanceCriteria = "Hash doğrulama algoritması SHA-256 ile kontrol edilmeli ve geçersiz imzada işlem iptal edilmeli.",
                Status = "New",
                CreatedAt = DateTime.UtcNow
            };

            // User Story 2 altında 2 Adet Task
            var task3 = new WorkItem
            {
                OrganizationId = defaultOrg.Id,
                TeamId = defaultTeam.Id,
                SprintId = sprint1.Id,
                ParentId = userStory2.Id,
                Type = "Task",
                Title = "Sipariş Onay Ekranı Arayüz Tasarımı",
                Description = "Kullanıcının sipariş numarasını ve satın aldığı ürünleri listelediği ekranın React bileşenlerinin geliştirilmesi.",
                AcceptanceCriteria = "Mobil ve masaüstü responsive tasarıma uygun olmalı ve sipariş numarası panoya kopyalanabilmeli.",
                Status = "Closed",
                CreatedAt = DateTime.UtcNow
            };

            var task4 = new WorkItem
            {
                OrganizationId = defaultOrg.Id,
                TeamId = defaultTeam.Id,
                SprintId = sprint1.Id,
                ParentId = userStory2.Id,
                Type = "Task",
                Title = "Fatura PDF İndirme Entegrasyonu",
                Description = "Fatura servisi ile haberleşip tek tıkla PDF oluşturup indiren butonun bağlanması.",
                AcceptanceCriteria = "PDF 1 sayfayı aşmayacak şekilde optimize edilmiş şablonla üretilmeli ve indirme 2 saniyeden kısa sürmeli.",
                Status = "Blocked",
                CreatedAt = DateTime.UtcNow
            };

            epic.SequenceNumber = 1;
            feature.SequenceNumber = 1;
            userStory1.SequenceNumber = 1;
            userStory2.SequenceNumber = 2;
            task1.SequenceNumber = 1;
            task2.SequenceNumber = 2;
            task3.SequenceNumber = 3;
            task4.SequenceNumber = 4;

            context.WorkItems.AddRange(task1, task2, task3, task4);
            context.SaveChanges();
        }
    }
}
