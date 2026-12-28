-- ========================================================
-- ASHURE Database: azure_clone.db (Multi-Tenant SaaS)
-- Faz 4 Multi-Tenant: Organizations Tablosu ve OrganizationId İzolasyonu
-- ========================================================

-- 0. Organizations (Tenant / Şirket) Tablosu
CREATE TABLE IF NOT EXISTS "Organizations" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_Organizations" PRIMARY KEY AUTOINCREMENT,
    "Name" TEXT NOT NULL,
    "Slug" TEXT NOT NULL UNIQUE,
    "CompanyType" TEXT NOT NULL DEFAULT 'software_tech',
    "CompanyTypeLabel" TEXT NOT NULL DEFAULT 'Yazılım & Teknoloji',
    "CreatedAt" TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP)
);

-- 1. Teams Tablosu
CREATE TABLE IF NOT EXISTS "Teams" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_Teams" PRIMARY KEY AUTOINCREMENT,
    "OrganizationId" INTEGER NOT NULL DEFAULT 1,
    "Name" TEXT NOT NULL,
    "Description" TEXT NULL,
    "IconColor" TEXT NOT NULL DEFAULT '#0078D4',
    "LeaderUserId" INTEGER NULL,
    "CreatedAt" TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP),
    CONSTRAINT "FK_Teams_Organizations_OrganizationId" FOREIGN KEY ("OrganizationId") REFERENCES "Organizations" ("Id") ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS "IX_Teams_OrganizationId" ON "Teams" ("OrganizationId");

-- 2. Sprints Tablosu
CREATE TABLE IF NOT EXISTS "Sprints" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_Sprints" PRIMARY KEY AUTOINCREMENT,
    "OrganizationId" INTEGER NOT NULL DEFAULT 1,
    "TeamId" INTEGER NOT NULL,
    "Name" TEXT NOT NULL,
    "StartDate" TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP),
    "EndDate" TEXT NOT NULL,
    "IsActive" INTEGER NOT NULL DEFAULT 1,
    "IsClosed" INTEGER NOT NULL DEFAULT 0,
    "ClosedAt" TEXT NULL,
    CONSTRAINT "FK_Sprints_Organizations_OrganizationId" FOREIGN KEY ("OrganizationId") REFERENCES "Organizations" ("Id") ON DELETE CASCADE,
    CONSTRAINT "FK_Sprints_Teams_TeamId" FOREIGN KEY ("TeamId") REFERENCES "Teams" ("Id") ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS "IX_Sprints_OrganizationId" ON "Sprints" ("OrganizationId");

-- 3. WorkItems Tablosu (Self-Referencing Hiyerarşik Ağaç)
CREATE TABLE IF NOT EXISTS "WorkItems" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_WorkItems" PRIMARY KEY AUTOINCREMENT,
    "OrganizationId" INTEGER NOT NULL DEFAULT 1,
    "TeamId" INTEGER NOT NULL,
    "SequenceNumber" INTEGER NOT NULL DEFAULT 0,
    "SprintId" INTEGER NULL,
    "ParentId" INTEGER NULL,
    "Type" TEXT NOT NULL, -- 'Epic', 'Feature', 'UserStory', 'Task', 'Bug'
    "Title" TEXT NOT NULL,
    "Description" TEXT NULL,
    "ExternalDependency" TEXT NULL,
    "AcceptanceCriteria" TEXT NULL,
    "StoryPoints" INTEGER NULL,
    "EstimatedHours" REAL NULL,
    "Priority" TEXT NOT NULL DEFAULT 'Medium', -- 'Critical', 'High', 'Medium', 'Low'
    "Status" TEXT NOT NULL DEFAULT 'New', -- 'New', 'Undone', 'Testing', 'Blocked', 'Closed'
    "AssigneeUserId" INTEGER NULL,
    "CreatedAt" TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP),
    CONSTRAINT "FK_WorkItems_Organizations_OrganizationId" FOREIGN KEY ("OrganizationId") REFERENCES "Organizations" ("Id") ON DELETE CASCADE,
    CONSTRAINT "FK_WorkItems_Teams_TeamId" FOREIGN KEY ("TeamId") REFERENCES "Teams" ("Id") ON DELETE CASCADE,
    CONSTRAINT "FK_WorkItems_Sprints_SprintId" FOREIGN KEY ("SprintId") REFERENCES "Sprints" ("Id") ON DELETE SET NULL,
    CONSTRAINT "FK_WorkItems_WorkItems_ParentId" FOREIGN KEY ("ParentId") REFERENCES "WorkItems" ("Id") ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS "IX_WorkItems_OrganizationId" ON "WorkItems" ("OrganizationId");
CREATE UNIQUE INDEX IF NOT EXISTS "IX_WorkItems_Org_Team_Type_Seq" ON "WorkItems" ("OrganizationId", "TeamId", "Type", "SequenceNumber");

-- 3b. WorkItemSequences Tablosu (Silinen numaraların tekrar kullanılmamasını garanti eder)
CREATE TABLE IF NOT EXISTS "WorkItemSequences" (
    "OrganizationId" INTEGER NOT NULL,
    "TeamId" INTEGER NOT NULL,
    "Type" TEXT NOT NULL,
    "LastNumber" INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY ("OrganizationId", "TeamId", "Type"),
    CONSTRAINT "FK_WorkItemSequences_Organizations_OrganizationId" FOREIGN KEY ("OrganizationId") REFERENCES "Organizations" ("Id") ON DELETE CASCADE,
    CONSTRAINT "FK_WorkItemSequences_Teams_TeamId" FOREIGN KEY ("TeamId") REFERENCES "Teams" ("Id") ON DELETE CASCADE
);

-- 4. WorkItemComments Tablosu
CREATE TABLE IF NOT EXISTS "WorkItemComments" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_WorkItemComments" PRIMARY KEY AUTOINCREMENT,
    "WorkItemId" INTEGER NOT NULL,
    "AuthorName" TEXT NOT NULL DEFAULT 'Ekip Üyesi',
    "Content" TEXT NOT NULL,
    "CreatedAt" TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP),
    CONSTRAINT "FK_WorkItemComments_WorkItems_WorkItemId" FOREIGN KEY ("WorkItemId") REFERENCES "WorkItems" ("Id") ON DELETE CASCADE
);

-- 5. WorkItemActivities Tablosu (Otomatik Aktivite Geçmişi)
CREATE TABLE IF NOT EXISTS "WorkItemActivities" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_WorkItemActivities" PRIMARY KEY AUTOINCREMENT,
    "WorkItemId" INTEGER NOT NULL,
    "Action" TEXT NOT NULL,
    "FieldName" TEXT NOT NULL,
    "OldValue" TEXT NULL,
    "NewValue" TEXT NULL,
    "CreatedAt" TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP),
    CONSTRAINT "FK_WorkItemActivities_WorkItems_WorkItemId" FOREIGN KEY ("WorkItemId") REFERENCES "WorkItems" ("Id") ON DELETE CASCADE
);

-- 6. Users Tablosu (Multi-Tenant Davetiye/Yönetici Kontrollü Auth — Patron > Leader > Member)
CREATE TABLE IF NOT EXISTS "Users" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_Users" PRIMARY KEY AUTOINCREMENT,
    "OrganizationId" INTEGER NOT NULL,
    "TeamId" INTEGER NULL,
    "Username" TEXT NOT NULL UNIQUE,
    "Email" TEXT NULL,
    "FullName" TEXT NOT NULL,
    "PasswordHash" TEXT NOT NULL,
    "Role" TEXT NOT NULL DEFAULT 'Member', -- 'Patron', 'Leader', 'Member'
    "RoleDefinitionId" INTEGER NULL,
    "HierarchyLevel" INTEGER NOT NULL DEFAULT 25,
    "IsActive" INTEGER NOT NULL DEFAULT 1,
    "MustChangePassword" INTEGER NOT NULL DEFAULT 1,
    "ProfileCompleted" INTEGER NOT NULL DEFAULT 1,
    "Phone" TEXT NULL,
    "Bio" TEXT NULL,
    "FailedLoginAttempts" INTEGER NOT NULL DEFAULT 0,
    "LockoutEnd" TEXT NULL,
    "DailyLimit" INTEGER NULL DEFAULT 5,
    "Title" TEXT NULL,
    "Skills" TEXT NULL,
    "Notes" TEXT NULL,
    "LastSeenAuditAt" TEXT NULL,
    "CreatedAt" TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP),
    CONSTRAINT "FK_Users_Organizations_OrganizationId" FOREIGN KEY ("OrganizationId") REFERENCES "Organizations" ("Id") ON DELETE CASCADE,
    CONSTRAINT "FK_Users_Teams_TeamId" FOREIGN KEY ("TeamId") REFERENCES "Teams" ("Id") ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS "IX_Users_OrganizationId" ON "Users" ("OrganizationId");
CREATE INDEX IF NOT EXISTS "IX_Users_TeamId" ON "Users" ("TeamId");
CREATE UNIQUE INDEX IF NOT EXISTS "IX_Users_Email_Lower_Unique" ON "Users" (lower("Email")) WHERE "Email" IS NOT NULL;

-- 6.1 Departments (Ağaç Yapılı Kurumsal Departmanlar)
CREATE TABLE IF NOT EXISTS "Departments" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_Departments" PRIMARY KEY AUTOINCREMENT,
    "OrganizationId" INTEGER NOT NULL,
    "Name" TEXT NOT NULL,
    "NormalizedName" TEXT NOT NULL,
    "ParentDepartmentId" INTEGER NULL,
    "IconName" TEXT NOT NULL DEFAULT 'IconFolder',
    "Color" TEXT NOT NULL DEFAULT '#0078D4',
    "IsSystemPreset" INTEGER NOT NULL DEFAULT 0,
    "IsArchived" INTEGER NOT NULL DEFAULT 0,
    "SortOrder" INTEGER NOT NULL DEFAULT 100,
    "CreatedAt" TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP),
    CONSTRAINT "FK_Departments_Organizations_OrganizationId" FOREIGN KEY ("OrganizationId") REFERENCES "Organizations" ("Id") ON DELETE CASCADE,
    CONSTRAINT "FK_Departments_Parent" FOREIGN KEY ("ParentDepartmentId") REFERENCES "Departments" ("Id") ON DELETE SET NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "IX_Departments_Org_Parent_Norm" ON "Departments" ("OrganizationId", COALESCE("ParentDepartmentId", 0), "NormalizedName");
CREATE INDEX IF NOT EXISTS "IX_Departments_Org" ON "Departments" ("OrganizationId");

-- 6.2 UserDepartments (M:N Çalışan-Departman İlişkisi)
CREATE TABLE IF NOT EXISTS "UserDepartments" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_UserDepartments" PRIMARY KEY AUTOINCREMENT,
    "OrganizationId" INTEGER NOT NULL,
    "UserId" INTEGER NOT NULL,
    "DepartmentId" INTEGER NOT NULL,
    "IsPrimary" INTEGER NOT NULL DEFAULT 0,
    "TitleNote" TEXT NULL,
    "AssignedByUserId" INTEGER NULL,
    "CreatedAt" TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP),
    CONSTRAINT "FK_UserDepartments_Organizations" FOREIGN KEY ("OrganizationId") REFERENCES "Organizations" ("Id") ON DELETE CASCADE,
    CONSTRAINT "FK_UserDepartments_Users" FOREIGN KEY ("UserId") REFERENCES "Users" ("Id") ON DELETE CASCADE,
    CONSTRAINT "FK_UserDepartments_Departments" FOREIGN KEY ("DepartmentId") REFERENCES "Departments" ("Id") ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "IX_UserDepartments_Org_User_Dept" ON "UserDepartments" ("OrganizationId", "UserId", "DepartmentId");
CREATE INDEX IF NOT EXISTS "IX_UserDepartments_Org_Dept" ON "UserDepartments" ("OrganizationId", "DepartmentId");
CREATE INDEX IF NOT EXISTS "IX_UserDepartments_Org_User" ON "UserDepartments" ("OrganizationId", "UserId");

-- 6.3 RoleDefinitions (Sayısal Hiyerarşili Rol Tanımları 1-100, Patron=100)
CREATE TABLE IF NOT EXISTS "RoleDefinitions" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_RoleDefinitions" PRIMARY KEY AUTOINCREMENT,
    "OrganizationId" INTEGER NOT NULL,
    "Name" TEXT NOT NULL,
    "Code" TEXT NOT NULL,
    "HierarchyLevel" INTEGER NOT NULL DEFAULT 25,
    "ScopeType" TEXT NOT NULL DEFAULT 'TEAM', -- 'COMPANY', 'DEPARTMENT', 'TEAM'
    "IsPatron" INTEGER NOT NULL DEFAULT 0,
    "IsProtected" INTEGER NOT NULL DEFAULT 0,
    "Color" TEXT NOT NULL DEFAULT '#0078D4',
    "Description" TEXT NULL,
    "DefaultPermissionsJson" TEXT NULL,
    "CreatedAt" TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP),
    CONSTRAINT "FK_RoleDefinitions_Organizations" FOREIGN KEY ("OrganizationId") REFERENCES "Organizations" ("Id") ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "IX_RoleDefinitions_Org_Code" ON "RoleDefinitions" ("OrganizationId", "Code");
CREATE INDEX IF NOT EXISTS "IX_RoleDefinitions_Org_Level" ON "RoleDefinitions" ("OrganizationId", "HierarchyLevel" DESC);

-- 6a. Tags & UserTags Tabloları (Organizasyon Bazlı Etiket / Unvan Sistemi)
CREATE TABLE IF NOT EXISTS "Tags" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_Tags" PRIMARY KEY AUTOINCREMENT,
    "OrganizationId" INTEGER NOT NULL,
    "Name" TEXT NOT NULL,
    "NormalizedName" TEXT NOT NULL,
    "Color" TEXT NOT NULL DEFAULT '#0078D4',
    "CreatedByUserId" INTEGER NULL,
    "CreatedAt" TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP),
    CONSTRAINT "FK_Tags_Organizations_OrganizationId" FOREIGN KEY ("OrganizationId") REFERENCES "Organizations" ("Id") ON DELETE CASCADE,
    CONSTRAINT "FK_Tags_Users_CreatedByUserId" FOREIGN KEY ("CreatedByUserId") REFERENCES "Users" ("Id") ON DELETE SET NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "IX_Tags_Org_NormalizedName" ON "Tags" ("OrganizationId", "NormalizedName");
CREATE INDEX IF NOT EXISTS "IX_Tags_OrganizationId" ON "Tags" ("OrganizationId");

CREATE TABLE IF NOT EXISTS "UserTags" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_UserTags" PRIMARY KEY AUTOINCREMENT,
    "OrganizationId" INTEGER NOT NULL,
    "UserId" INTEGER NOT NULL,
    "TagId" INTEGER NOT NULL,
    "AssignedByUserId" INTEGER NULL,
    "CreatedAt" TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP),
    CONSTRAINT "FK_UserTags_Organizations_OrganizationId" FOREIGN KEY ("OrganizationId") REFERENCES "Organizations" ("Id") ON DELETE CASCADE,
    CONSTRAINT "FK_UserTags_Users_UserId" FOREIGN KEY ("UserId") REFERENCES "Users" ("Id") ON DELETE CASCADE,
    CONSTRAINT "FK_UserTags_Tags_TagId" FOREIGN KEY ("TagId") REFERENCES "Tags" ("Id") ON DELETE CASCADE,
    CONSTRAINT "FK_UserTags_Users_AssignedByUserId" FOREIGN KEY ("AssignedByUserId") REFERENCES "Users" ("Id") ON DELETE SET NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "IX_UserTags_Org_User_Tag" ON "UserTags" ("OrganizationId", "UserId", "TagId");
CREATE INDEX IF NOT EXISTS "IX_UserTags_Org_Tag" ON "UserTags" ("OrganizationId", "TagId");
CREATE INDEX IF NOT EXISTS "IX_UserTags_Org_User" ON "UserTags" ("OrganizationId", "UserId");

-- 6b. TeamMembers Tablosu (M:N Çoklu Ekip Üyeliği ve Liderlik Senkronizasyonu)
CREATE TABLE IF NOT EXISTS "TeamMembers" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_TeamMembers" PRIMARY KEY AUTOINCREMENT,
    "OrganizationId" INTEGER NOT NULL,
    "TeamId" INTEGER NOT NULL,
    "UserId" INTEGER NOT NULL,
    "RoleInTeam" TEXT NOT NULL DEFAULT 'Member', -- 'Leader', 'Member'
    "AddedByUserId" INTEGER NULL,
    "JoinedAt" TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP),
    CONSTRAINT "FK_TeamMembers_Organizations_OrganizationId" FOREIGN KEY ("OrganizationId") REFERENCES "Organizations" ("Id") ON DELETE CASCADE,
    CONSTRAINT "FK_TeamMembers_Teams_TeamId" FOREIGN KEY ("TeamId") REFERENCES "Teams" ("Id") ON DELETE CASCADE,
    CONSTRAINT "FK_TeamMembers_Users_UserId" FOREIGN KEY ("UserId") REFERENCES "Users" ("Id") ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "IX_TeamMembers_Org_Team_User" ON "TeamMembers" ("OrganizationId", "TeamId", "UserId");
CREATE INDEX IF NOT EXISTS "IX_TeamMembers_Org_User" ON "TeamMembers" ("OrganizationId", "UserId");
CREATE INDEX IF NOT EXISTS "IX_TeamMembers_Org_Team" ON "TeamMembers" ("OrganizationId", "TeamId");

-- 7. UserPermissions Tablosu (Granüler Yetki Bayrakları)
CREATE TABLE IF NOT EXISTS "UserPermissions" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_UserPermissions" PRIMARY KEY AUTOINCREMENT,
    "UserId" INTEGER NOT NULL UNIQUE,
    "CanCreateEpic" INTEGER NOT NULL DEFAULT 0,
    "CanCreateFeature" INTEGER NOT NULL DEFAULT 0,
    "CanCreateUserStory" INTEGER NOT NULL DEFAULT 0,
    "CanCreateSprint" INTEGER NOT NULL DEFAULT 0,
    "CanManageDependencies" INTEGER NOT NULL DEFAULT 0,
    "CanViewSubordinateAudit" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "FK_UserPermissions_Users_UserId" FOREIGN KEY ("UserId") REFERENCES "Users" ("Id") ON DELETE CASCADE
);

-- 8. RefreshTokens Tablosu (Yalnızca SHA-256 Hash Saklanır)
CREATE TABLE IF NOT EXISTS "RefreshTokens" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_RefreshTokens" PRIMARY KEY AUTOINCREMENT,
    "UserId" INTEGER NOT NULL,
    "TokenHash" TEXT NOT NULL UNIQUE,
    "ExpiresAt" TEXT NOT NULL,
    "RevokedAt" TEXT NULL,
    "CreatedAt" TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP),
    CONSTRAINT "FK_RefreshTokens_Users_UserId" FOREIGN KEY ("UserId") REFERENCES "Users" ("Id") ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS "IX_RefreshTokens_UserId" ON "RefreshTokens" ("UserId");

-- 9. AuditLogs Tablosu (Multi-Tenant Güvenlik ve Yetki Denetim Kayıtları)
CREATE TABLE IF NOT EXISTS "AuditLogs" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_AuditLogs" PRIMARY KEY AUTOINCREMENT,
    "OrganizationId" INTEGER NULL,
    "UserId" INTEGER NULL,
    "ActorRole" TEXT NULL,
    "ActorHierarchyLevel" INTEGER NULL,
    "TargetUserId" INTEGER NULL,
    "TargetHierarchyLevel" INTEGER NULL,
    "TeamId" INTEGER NULL,
    "Action" TEXT NOT NULL,
    "TargetType" TEXT NULL,
    "TargetId" TEXT NULL,
    "Details" TEXT NULL,
    "MetadataJson" TEXT NULL,
    "IpAddress" TEXT NULL,
    "CreatedAt" TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP),
    CONSTRAINT "FK_AuditLogs_Organizations_OrganizationId" FOREIGN KEY ("OrganizationId") REFERENCES "Organizations" ("Id") ON DELETE CASCADE,
    CONSTRAINT "FK_AuditLogs_Users_UserId" FOREIGN KEY ("UserId") REFERENCES "Users" ("Id") ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS "IX_AuditLogs_OrganizationId" ON "AuditLogs" ("OrganizationId");
CREATE INDEX IF NOT EXISTS "IX_AuditLogs_CreatedAt" ON "AuditLogs" ("CreatedAt");
CREATE INDEX IF NOT EXISTS "IX_AuditLogs_TeamId" ON "AuditLogs" ("TeamId");
CREATE INDEX IF NOT EXISTS "IX_AuditLogs_Org_Target_CreatedAt" ON "AuditLogs" ("OrganizationId", "TargetUserId", "CreatedAt" DESC);
CREATE INDEX IF NOT EXISTS "IX_AuditLogs_Org_ActorRole_CreatedAt" ON "AuditLogs" ("OrganizationId", "ActorRole", "CreatedAt" DESC);

-- 10. DailyProgressLogs Tablosu (Günlük Story Point Takibi)
CREATE TABLE IF NOT EXISTS "DailyProgressLogs" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_DailyProgressLogs" PRIMARY KEY AUTOINCREMENT,
    "OrganizationId" INTEGER NOT NULL,
    "UserId" INTEGER NOT NULL,
    "Date" TEXT NOT NULL, -- 'YYYY-MM-DD'
    "CompletedPoints" INTEGER NOT NULL DEFAULT 0,
    "DailyLimit" INTEGER NOT NULL DEFAULT 5,
    "IsBelowLimit" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "FK_DailyProgressLogs_Organizations_OrganizationId" FOREIGN KEY ("OrganizationId") REFERENCES "Organizations" ("Id") ON DELETE CASCADE,
    CONSTRAINT "FK_DailyProgressLogs_Users_UserId" FOREIGN KEY ("UserId") REFERENCES "Users" ("Id") ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "IX_DailyProgressLogs_Org_User_Date" ON "DailyProgressLogs" ("OrganizationId", "UserId", "Date");

-- 11. Notifications Tablosu (Kullanıcıya Özel Bildirimler ve 3 Gün Limit Altı Uyarıları)
CREATE TABLE IF NOT EXISTS "Notifications" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_Notifications" PRIMARY KEY AUTOINCREMENT,
    "OrganizationId" INTEGER NOT NULL,
    "UserId" INTEGER NOT NULL,
    "Type" TEXT NOT NULL, -- 'LowProgressWarning', 'DependencyCreated', 'DependencyResolved'
    "Title" TEXT NOT NULL,
    "Message" TEXT NOT NULL,
    "RelatedWorkItemId" INTEGER NULL,
    "WindowKey" TEXT NULL,
    "IsRead" INTEGER NOT NULL DEFAULT 0,
    "CreatedAt" TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP),
    CONSTRAINT "FK_Notifications_Organizations_OrganizationId" FOREIGN KEY ("OrganizationId") REFERENCES "Organizations" ("Id") ON DELETE CASCADE,
    CONSTRAINT "FK_Notifications_Users_UserId" FOREIGN KEY ("UserId") REFERENCES "Users" ("Id") ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS "IX_Notifications_Org_User_Read" ON "Notifications" ("OrganizationId", "UserId", "IsRead");

-- 12. WorkItemDependencies Tablosu (Birimler Arası Çapraz Bağımlılıklar)
CREATE TABLE IF NOT EXISTS "WorkItemDependencies" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_WorkItemDependencies" PRIMARY KEY AUTOINCREMENT,
    "OrganizationId" INTEGER NOT NULL,
    "SourceWorkItemId" INTEGER NULL,
    "SourceSprintId" INTEGER NULL,
    "SourceTeamId" INTEGER NOT NULL,
    "TargetTeamId" INTEGER NULL,
    "TargetMode" TEXT NOT NULL DEFAULT 'TEAM', -- 'TEAM', 'DEPARTMENT', 'USER', 'ROLE', 'TAG'
    "TargetUserId" INTEGER NULL,
    "TargetTagId" INTEGER NULL,
    "TargetDepartmentId" INTEGER NULL,
    "TargetRoleDefinitionId" INTEGER NULL,
    "BasePoints" INTEGER NOT NULL DEFAULT 2,
    "BonusPoints" INTEGER NOT NULL DEFAULT 0,
    "Description" TEXT NOT NULL,
    "Status" TEXT NOT NULL DEFAULT 'Pending', -- 'Pending', 'InProgress', 'Resolved', 'Rejected'
    "ResolvedByUserId" INTEGER NULL,
    "ResolvedAt" TEXT NULL,
    "CreatedAt" TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP),
    CONSTRAINT "FK_WorkItemDependencies_Organizations_OrganizationId" FOREIGN KEY ("OrganizationId") REFERENCES "Organizations" ("Id") ON DELETE CASCADE,
    CONSTRAINT "FK_WorkItemDependencies_WorkItems_SourceWorkItemId" FOREIGN KEY ("SourceWorkItemId") REFERENCES "WorkItems" ("Id") ON DELETE CASCADE,
    CONSTRAINT "FK_WorkItemDependencies_Sprints_SourceSprintId" FOREIGN KEY ("SourceSprintId") REFERENCES "Sprints" ("Id") ON DELETE CASCADE,
    CONSTRAINT "FK_WorkItemDependencies_Teams_SourceTeamId" FOREIGN KEY ("SourceTeamId") REFERENCES "Teams" ("Id") ON DELETE CASCADE,
    CONSTRAINT "FK_WorkItemDependencies_Teams_TargetTeamId" FOREIGN KEY ("TargetTeamId") REFERENCES "Teams" ("Id") ON DELETE SET NULL,
    CONSTRAINT "FK_WorkItemDependencies_Users_TargetUserId" FOREIGN KEY ("TargetUserId") REFERENCES "Users" ("Id") ON DELETE SET NULL,
    CONSTRAINT "FK_WorkItemDependencies_Tags_TargetTagId" FOREIGN KEY ("TargetTagId") REFERENCES "Tags" ("Id") ON DELETE SET NULL,
    CONSTRAINT "FK_WorkItemDependencies_Users_ResolvedByUserId" FOREIGN KEY ("ResolvedByUserId") REFERENCES "Users" ("Id") ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS "IX_WorkItemDependencies_Org_SourceTeam" ON "WorkItemDependencies" ("OrganizationId", "SourceTeamId");
CREATE INDEX IF NOT EXISTS "IX_WorkItemDependencies_Org_TargetTeam" ON "WorkItemDependencies" ("OrganizationId", "TargetTeamId");
CREATE INDEX IF NOT EXISTS "IX_WorkItemDependencies_Org_TargetUser" ON "WorkItemDependencies" ("OrganizationId", "TargetUserId");
CREATE INDEX IF NOT EXISTS "IX_WorkItemDependencies_Org_TargetTag" ON "WorkItemDependencies" ("OrganizationId", "TargetTagId");
CREATE INDEX IF NOT EXISTS "IX_WorkItemDependencies_Org_SourceWorkItem" ON "WorkItemDependencies" ("OrganizationId", "SourceWorkItemId");
CREATE INDEX IF NOT EXISTS "IX_WorkItemDependencies_Org_SourceSprint" ON "WorkItemDependencies" ("OrganizationId", "SourceSprintId");

-- 12b. DependencyRecipients Tablosu (Etiket/Kişi Bazlı Ortak Bağımlılık Alıcıları)
CREATE TABLE IF NOT EXISTS "DependencyRecipients" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_DependencyRecipients" PRIMARY KEY AUTOINCREMENT,
    "OrganizationId" INTEGER NOT NULL,
    "DependencyId" INTEGER NOT NULL,
    "UserId" INTEGER NOT NULL,
    "TagId" INTEGER NULL,
    "DepartmentId" INTEGER NULL,
    "RoleDefinitionId" INTEGER NULL,
    "RecipientStatus" TEXT NOT NULL DEFAULT 'OPEN', -- 'OPEN', 'RESOLVED_BY_SELF', 'RESOLVED_BY_OTHER'
    "AwardedPoints" INTEGER NOT NULL DEFAULT 0,
    "CreatedAt" TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP),
    CONSTRAINT "FK_DependencyRecipients_Organizations_OrganizationId" FOREIGN KEY ("OrganizationId") REFERENCES "Organizations" ("Id") ON DELETE CASCADE,
    CONSTRAINT "FK_DependencyRecipients_Dependencies_DependencyId" FOREIGN KEY ("DependencyId") REFERENCES "WorkItemDependencies" ("Id") ON DELETE CASCADE,
    CONSTRAINT "FK_DependencyRecipients_Users_UserId" FOREIGN KEY ("UserId") REFERENCES "Users" ("Id") ON DELETE CASCADE,
    CONSTRAINT "FK_DependencyRecipients_Tags_TagId" FOREIGN KEY ("TagId") REFERENCES "Tags" ("Id") ON DELETE SET NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "IX_DependencyRecipients_Org_Dep_User" ON "DependencyRecipients" ("OrganizationId", "DependencyId", "UserId");
CREATE INDEX IF NOT EXISTS "IX_DependencyRecipients_Org_User" ON "DependencyRecipients" ("OrganizationId", "UserId");
CREATE INDEX IF NOT EXISTS "IX_DependencyRecipients_Org_Dep" ON "DependencyRecipients" ("OrganizationId", "DependencyId");

-- 12c. PointAwards Tablosu (Ortak İş / Bonus Puan Kayıtları — Idempotent)
CREATE TABLE IF NOT EXISTS "PointAwards" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_PointAwards" PRIMARY KEY AUTOINCREMENT,
    "OrganizationId" INTEGER NOT NULL,
    "UserId" INTEGER NOT NULL,
    "SourceType" TEXT NOT NULL, -- 'DependencyResolved'
    "SourceId" INTEGER NOT NULL,
    "BasePoints" INTEGER NOT NULL DEFAULT 0,
    "BonusPoints" INTEGER NOT NULL DEFAULT 0,
    "TotalPoints" INTEGER NOT NULL DEFAULT 0,
    "Reason" TEXT NULL,
    "CreatedAt" TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP),
    CONSTRAINT "FK_PointAwards_Organizations_OrganizationId" FOREIGN KEY ("OrganizationId") REFERENCES "Organizations" ("Id") ON DELETE CASCADE,
    CONSTRAINT "FK_PointAwards_Users_UserId" FOREIGN KEY ("UserId") REFERENCES "Users" ("Id") ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "IX_PointAwards_Org_Source" ON "PointAwards" ("OrganizationId", "SourceType", "SourceId");
CREATE INDEX IF NOT EXISTS "IX_PointAwards_Org_User" ON "PointAwards" ("OrganizationId", "UserId");

-- 13. MessageThreads Tablosu (AES-256-GCM Şifreli Konu Başlığı)
CREATE TABLE IF NOT EXISTS "MessageThreads" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_MessageThreads" PRIMARY KEY AUTOINCREMENT,
    "OrganizationId" INTEGER NOT NULL,
    "SubjectCiphertext" TEXT NOT NULL,
    "SubjectNonce" TEXT NOT NULL,
    "SubjectTag" TEXT NOT NULL,
    "KeyVersion" INTEGER NOT NULL DEFAULT 1,
    "CreatedByUserId" INTEGER NOT NULL,
    "CreatedAt" TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP),
    "LastMessageAt" TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP),
    CONSTRAINT "FK_MessageThreads_Organizations_OrganizationId" FOREIGN KEY ("OrganizationId") REFERENCES "Organizations" ("Id") ON DELETE CASCADE,
    CONSTRAINT "FK_MessageThreads_Users_CreatedByUserId" FOREIGN KEY ("CreatedByUserId") REFERENCES "Users" ("Id") ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS "IX_MessageThreads_Org_LastMessage" ON "MessageThreads" ("OrganizationId", "LastMessageAt" DESC);
CREATE INDEX IF NOT EXISTS "IX_MessageThreads_Org_CreatedBy" ON "MessageThreads" ("OrganizationId", "CreatedByUserId");

-- 14. MessageParticipants Tablosu (To / Cc Katılımcıları ve Okunma Durumu)
CREATE TABLE IF NOT EXISTS "MessageParticipants" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_MessageParticipants" PRIMARY KEY AUTOINCREMENT,
    "OrganizationId" INTEGER NOT NULL,
    "ThreadId" INTEGER NOT NULL,
    "UserId" INTEGER NOT NULL,
    "Role" TEXT NOT NULL DEFAULT 'To', -- 'To', 'Cc'
    "IsRead" INTEGER NOT NULL DEFAULT 0,
    "LastReadAt" TEXT NULL,
    CONSTRAINT "FK_MessageParticipants_Organizations_OrganizationId" FOREIGN KEY ("OrganizationId") REFERENCES "Organizations" ("Id") ON DELETE CASCADE,
    CONSTRAINT "FK_MessageParticipants_Threads_ThreadId" FOREIGN KEY ("ThreadId") REFERENCES "MessageThreads" ("Id") ON DELETE CASCADE,
    CONSTRAINT "FK_MessageParticipants_Users_UserId" FOREIGN KEY ("UserId") REFERENCES "Users" ("Id") ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "IX_MessageParticipants_Org_Thread_User" ON "MessageParticipants" ("OrganizationId", "ThreadId", "UserId");
CREATE INDEX IF NOT EXISTS "IX_MessageParticipants_Org_User_Read" ON "MessageParticipants" ("OrganizationId", "UserId", "IsRead");

-- 15. Messages Tablosu (AES-256-GCM Şifreli Mesaj İçeriği)
CREATE TABLE IF NOT EXISTS "Messages" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_Messages" PRIMARY KEY AUTOINCREMENT,
    "OrganizationId" INTEGER NOT NULL,
    "ThreadId" INTEGER NOT NULL,
    "SenderId" INTEGER NOT NULL,
    "BodyCiphertext" TEXT NOT NULL,
    "BodyNonce" TEXT NOT NULL,
    "BodyTag" TEXT NOT NULL,
    "KeyVersion" INTEGER NOT NULL DEFAULT 1,
    "CreatedAt" TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP),
    CONSTRAINT "FK_Messages_Organizations_OrganizationId" FOREIGN KEY ("OrganizationId") REFERENCES "Organizations" ("Id") ON DELETE CASCADE,
    CONSTRAINT "FK_Messages_Threads_ThreadId" FOREIGN KEY ("ThreadId") REFERENCES "MessageThreads" ("Id") ON DELETE CASCADE,
    CONSTRAINT "FK_Messages_Users_SenderId" FOREIGN KEY ("SenderId") REFERENCES "Users" ("Id") ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS "IX_Messages_Org_Thread_Created" ON "Messages" ("OrganizationId", "ThreadId", "CreatedAt");

-- 16. MessageMentions Tablosu (@Kullanıcı ve #İşÖğesi Bağlantıları)
CREATE TABLE IF NOT EXISTS "MessageMentions" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_MessageMentions" PRIMARY KEY AUTOINCREMENT,
    "OrganizationId" INTEGER NOT NULL,
    "MessageId" INTEGER NOT NULL,
    "MentionedUserId" INTEGER NULL,
    "MentionedTagId" INTEGER NULL,
    "MentionedDepartmentId" INTEGER NULL,
    "MentionedRoleDefinitionId" INTEGER NULL,
    "LinkedWorkItemId" INTEGER NULL,
    CONSTRAINT "FK_MessageMentions_Organizations_OrganizationId" FOREIGN KEY ("OrganizationId") REFERENCES "Organizations" ("Id") ON DELETE CASCADE,
    CONSTRAINT "FK_MessageMentions_Messages_MessageId" FOREIGN KEY ("MessageId") REFERENCES "Messages" ("Id") ON DELETE CASCADE,
    CONSTRAINT "FK_MessageMentions_Users_MentionedUserId" FOREIGN KEY ("MentionedUserId") REFERENCES "Users" ("Id") ON DELETE SET NULL,
    CONSTRAINT "FK_MessageMentions_Tags_MentionedTagId" FOREIGN KEY ("MentionedTagId") REFERENCES "Tags" ("Id") ON DELETE SET NULL,
    CONSTRAINT "FK_MessageMentions_WorkItems_LinkedWorkItemId" FOREIGN KEY ("LinkedWorkItemId") REFERENCES "WorkItems" ("Id") ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS "IX_MessageMentions_Org_Message" ON "MessageMentions" ("OrganizationId", "MessageId");
CREATE INDEX IF NOT EXISTS "IX_MessageMentions_Org_WorkItem" ON "MessageMentions" ("OrganizationId", "LinkedWorkItemId");

-- Phase 5 Bileşik Performans İndeksleri
CREATE INDEX IF NOT EXISTS "IX_Sprints_Org_Team" ON "Sprints" ("OrganizationId", "TeamId");
CREATE INDEX IF NOT EXISTS "IX_WorkItems_Org_Team_Sprint_Status" ON "WorkItems" ("OrganizationId", "TeamId", "SprintId", "Status");
CREATE INDEX IF NOT EXISTS "IX_WorkItems_Org_Team_Assignee" ON "WorkItems" ("OrganizationId", "TeamId", "AssigneeUserId");
CREATE INDEX IF NOT EXISTS "IX_Users_Org_Team" ON "Users" ("OrganizationId", "TeamId");
CREATE INDEX IF NOT EXISTS "IX_AuditLogs_Org_CreatedAt" ON "AuditLogs" ("OrganizationId", "CreatedAt" DESC);
