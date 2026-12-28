'use strict';

// ====================================================================
// ASHURE — 10 Sektör Preset Şablonları
// CompanyType -> Departman Ağacı -> Sayısal Hiyerarşili Rol Şablonları
// ====================================================================

const DEFAULT_PATRON_PERMS = {
  canCreateEpic: true,
  canCreateFeature: true,
  canCreateUserStory: true,
  canCreateSprint: true,
  canManageDependencies: true,
  canViewSubordinateAudit: true,
};

const DEFAULT_EXEC_PERMS = {
  canCreateEpic: true,
  canCreateFeature: true,
  canCreateUserStory: true,
  canCreateSprint: true,
  canManageDependencies: true,
  canViewSubordinateAudit: true,
};

const DEFAULT_MANAGER_PERMS = {
  canCreateEpic: true,
  canCreateFeature: true,
  canCreateUserStory: true,
  canCreateSprint: true,
  canManageDependencies: true,
  canViewSubordinateAudit: false,
};

const DEFAULT_LEADER_PERMS = {
  canCreateEpic: true,
  canCreateFeature: true,
  canCreateUserStory: true,
  canCreateSprint: true,
  canManageDependencies: true,
  canViewSubordinateAudit: false,
};

const DEFAULT_SENIOR_PERMS = {
  canCreateEpic: false,
  canCreateFeature: true,
  canCreateUserStory: true,
  canCreateSprint: false,
  canManageDependencies: true,
  canViewSubordinateAudit: false,
};

const DEFAULT_MEMBER_PERMS = {
  canCreateEpic: false,
  canCreateFeature: false,
  canCreateUserStory: false,
  canCreateSprint: false,
  canManageDependencies: false,
  canViewSubordinateAudit: false,
};

function buildBaseRoles(overrides = {}) {
  const specs = [
    {
      code: 'PATRON',
      name: overrides.PATRON || 'Patron',
      hierarchyLevel: 100,
      scopeType: 'COMPANY',
      isPatron: true,
      isProtected: true,
      color: '#0F172A',
      description: 'Şirketin mutlak yöneticisidir; tüm departmanlar, roller ve denetim kayıtları üzerinde tam yetkiye sahiptir.',
      defaultPermissions: DEFAULT_PATRON_PERMS,
    },
    {
      code: 'C_LEVEL',
      name: overrides.C_LEVEL || 'Genel Müdür / C-Level',
      hierarchyLevel: 90,
      scopeType: 'COMPANY',
      isPatron: false,
      isProtected: false,
      color: '#1E40AF',
      description: 'Şirket genelinde kendisinden düşük seviyedeki tüm departman ve ekipleri yönetebilir.',
      defaultPermissions: DEFAULT_EXEC_PERMS,
    },
    {
      code: 'DIRECTOR',
      name: overrides.DIRECTOR || 'Direktör / Bölüm Başkanı',
      hierarchyLevel: 75,
      scopeType: 'DEPARTMENT',
      isPatron: false,
      isProtected: false,
      color: '#0078D4',
      description: 'Bağlı olduğu departman ve alt departmanlardaki 74 ve altı rolleri yönetir.',
      defaultPermissions: DEFAULT_EXEC_PERMS,
    },
    {
      code: 'DEPT_MANAGER',
      name: overrides.DEPT_MANAGER || 'Departman Müdürü / Şef',
      hierarchyLevel: 60,
      scopeType: 'DEPARTMENT',
      isPatron: false,
      isProtected: false,
      color: '#0F766E',
      description: 'Kendi departmanı ve alt birimlerinde 59 ve altı rolleri yönetebilir.',
      defaultPermissions: DEFAULT_MANAGER_PERMS,
    },
    {
      code: 'TEAM_LEADER',
      name: overrides.TEAM_LEADER || 'Takım Lideri / Leader',
      hierarchyLevel: 45,
      scopeType: 'TEAM',
      isPatron: false,
      isProtected: false,
      color: '#7C3AED',
      description: 'Lideri olduğu ekipteki 44 ve altı üyelerin işlerini, limitlerini ve izinlerini yönetir.',
      defaultPermissions: DEFAULT_LEADER_PERMS,
    },
    {
      code: 'SENIOR',
      name: overrides.SENIOR || 'Kıdemli Uzman / Senior',
      hierarchyLevel: 35,
      scopeType: 'TEAM',
      isPatron: false,
      isProtected: false,
      color: '#0369A1',
      description: 'Kıdemli uygulayıcıdır; iş öğesi ve bağımlılık süreçlerine aktif katkı sağlar.',
      defaultPermissions: DEFAULT_SENIOR_PERMS,
    },
    {
      code: 'MEMBER',
      name: overrides.MEMBER || 'Uzman / Ekip Üyesi',
      hierarchyLevel: 25,
      scopeType: 'TEAM',
      isPatron: false,
      isProtected: false,
      color: '#059669',
      description: 'Standart ekip üyesidir; atanan işleri yürütür ve ekip şeffaflığına dahildir.',
      defaultPermissions: DEFAULT_MEMBER_PERMS,
    },
    {
      code: 'JUNIOR',
      name: overrides.JUNIOR || 'Asistan / Junior',
      hierarchyLevel: 15,
      scopeType: 'TEAM',
      isPatron: false,
      isProtected: false,
      color: '#D97706',
      description: 'Operasyonel destek ve gelişim aşamasındaki ekip üyesidir.',
      defaultPermissions: DEFAULT_MEMBER_PERMS,
    },
    {
      code: 'INTERN',
      name: overrides.INTERN || 'Stajyer / Intern',
      hierarchyLevel: 10,
      scopeType: 'TEAM',
      isPatron: false,
      isProtected: false,
      color: '#64748B',
      description: 'Sınırlı yetkili stajyer / gözlemci hesabıdır.',
      defaultPermissions: DEFAULT_MEMBER_PERMS,
    },
  ];
  return specs;
}

const SECTOR_PRESETS = [
  {
    key: 'software_tech',
    label: 'Yazılım & Teknoloji',
    shortLabel: 'Yazılım',
    description: 'Ürün geliştirme, mühendislik, DevOps, veri, güvenlik ve kurumsal ekipler.',
    iconName: 'IconLayers',
    color: '#0078D4',
    departments: [
      {
        name: 'Yazılım Geliştirme',
        iconName: 'IconLayers',
        color: '#0078D4',
        children: [
          { name: 'Backend', iconName: 'IconHash', color: '#0369A1' },
          { name: 'Frontend', iconName: 'IconColumns', color: '#0284C7' },
          { name: 'Mobil', iconName: 'IconTarget', color: '#0F766E' },
          { name: 'Oyun / Gömülü', iconName: 'IconGitBranch', color: '#7C3AED' },
        ],
      },
      { name: 'DevOps & Altyapı', iconName: 'IconShield', color: '#475569' },
      { name: 'QA & Test', iconName: 'IconCheckCheck', color: '#059669' },
      { name: 'Veri & Yapay Zeka', iconName: 'IconSliders', color: '#7C3AED' },
      { name: 'Siber Güvenlik', iconName: 'IconLock', color: '#DC2626' },
      { name: 'Ürün Yönetimi', iconName: 'IconSprint', color: '#D97706' },
      { name: 'UI/UX Tasarım', iconName: 'IconEdit', color: '#DB2777' },
      { name: 'Müşteri Başarısı & Destek', iconName: 'IconMessage', color: '#0F766E' },
      { name: 'Satış & İş Geliştirme', iconName: 'IconBriefcase', color: '#0078D4' },
      { name: 'Pazarlama', iconName: 'IconBell', color: '#DB2777' },
      { name: 'İnsan Kaynakları', iconName: 'IconUsers', color: '#059669' },
      { name: 'Finans & Hukuk', iconName: 'IconBuilding', color: '#475569' },
    ],
    roles: buildBaseRoles({
      C_LEVEL: 'CTO / VP Engineering / CEO',
      DIRECTOR: 'Mühendislik Direktörü',
      DEPT_MANAGER: 'Birim Müdürü / Tech Manager',
      TEAM_LEADER: 'Tech Lead / Takım Lideri',
      SENIOR: 'Senior Geliştirici / Kıdemli Uzman',
      MEMBER: 'Yazılım Uzmanı / Member',
      JUNIOR: 'Junior Geliştirici',
      INTERN: 'Stajyer / Intern',
    }),
  },
  {
    key: 'ecommerce_retail',
    label: 'E-Ticaret & Perakende',
    shortLabel: 'E-Ticaret',
    description: 'Kategori, mağaza, depo/fulfillment, performans pazarlama ve müşteri ilişkileri.',
    iconName: 'IconBriefcase',
    color: '#0F766E',
    departments: [
      { name: 'Kategori & Ürün Yönetimi', iconName: 'IconLayers', color: '#0F766E' },
      { name: 'Satın Alma & Tedarikçi', iconName: 'IconBriefcase', color: '#0369A1' },
      { name: 'Depo & Lojistik / Fulfillment', iconName: 'IconFolder', color: '#D97706' },
      { name: 'Mağaza Operasyonları', iconName: 'IconBuilding', color: '#0078D4' },
      { name: 'Pazarlama & Performans', iconName: 'IconTarget', color: '#DB2777' },
      { name: 'Müşteri İlişkileri / Çağrı Merkezi', iconName: 'IconMessage', color: '#059669' },
      { name: 'Teknoloji & E-Ticaret Altyapı', iconName: 'IconSliders', color: '#7C3AED' },
      { name: 'Finans & Muhasebe', iconName: 'IconShield', color: '#475569' },
      { name: 'İnsan Kaynakları', iconName: 'IconUsers', color: '#059669' },
      { name: 'Hukuk & İade', iconName: 'IconLock', color: '#DC2626' },
    ],
    roles: buildBaseRoles({
      C_LEVEL: 'Genel Müdür / COO',
      DIRECTOR: 'Ticaret / Kategori Direktörü',
      DEPT_MANAGER: 'Kategori / Depo Müdürü',
      TEAM_LEADER: 'Mağaza / Operasyon Şefi',
      SENIOR: 'Kıdemli Uzman',
      MEMBER: 'Uzman / Temsilci',
      JUNIOR: 'Operasyon Asistanı',
      INTERN: 'Stajyer / Intern',
    }),
  },
  {
    key: 'manufacturing_engineering',
    label: 'Üretim & Sanayi / Mühendislik',
    shortLabel: 'Üretim',
    description: 'Fabrika üretim hatları, Ar-Ge, kalite, bakım, İSG ve tedarik zinciri.',
    iconName: 'IconSliders',
    color: '#475569',
    departments: [
      { name: 'Üretim Planlama', iconName: 'IconCalendar', color: '#0078D4' },
      { name: 'Fabrika & Üretim Hatları', iconName: 'IconLayers', color: '#475569' },
      { name: 'Ar-Ge & Tasarım', iconName: 'IconSprint', color: '#7C3AED' },
      { name: 'Kalite Kontrol & Güvence', iconName: 'IconCheckCheck', color: '#059669' },
      { name: 'Bakım & Onarım', iconName: 'IconSliders', color: '#D97706' },
      { name: 'İş Sağlığı ve Güvenliği (İSG)', iconName: 'IconShield', color: '#DC2626' },
      { name: 'Satın Alma & Tedarik Zinciri', iconName: 'IconLink', color: '#0369A1' },
      { name: 'Lojistik & Sevkiyat', iconName: 'IconFolder', color: '#0F766E' },
      { name: 'Satış & İhracat', iconName: 'IconBriefcase', color: '#0078D4' },
      { name: 'Finans & Muhasebe', iconName: 'IconBuilding', color: '#475569' },
      { name: 'İnsan Kaynakları', iconName: 'IconUsers', color: '#059669' },
    ],
    roles: buildBaseRoles({
      C_LEVEL: 'Genel Müdür / CEO',
      DIRECTOR: 'Fabrika / Üretim Direktörü',
      DEPT_MANAGER: 'Üretim Müdürü / Başmühendis',
      TEAM_LEADER: 'Vardiya Amiri / Şef',
      SENIOR: 'Kıdemli Mühendis / Uzman',
      MEMBER: 'Mühendis / Teknisyen',
      JUNIOR: 'Yardımcı Teknisyen / Asistan',
      INTERN: 'Stajyer Mühendis',
    }),
  },
  {
    key: 'media_agency',
    label: 'Medya, Ajans & Kreatif Stüdyo',
    shortLabel: 'Ajans',
    description: 'Müşteri ilişkileri, kreatif, metin, prodüksiyon, performans medya ve PR.',
    iconName: 'IconEdit',
    color: '#DB2777',
    departments: [
      { name: 'Müşteri İlişkileri / Account', iconName: 'IconUsers', color: '#0078D4' },
      { name: 'Strateji & Planlama', iconName: 'IconTarget', color: '#7C3AED' },
      { name: 'Kreatif & Sanat Yönetimi', iconName: 'IconEdit', color: '#DB2777' },
      { name: 'Metin Yazarlığı', iconName: 'IconList', color: '#0F766E' },
      { name: 'Video, Ses & Prodüksiyon', iconName: 'IconEye', color: '#D97706' },
      { name: 'Sosyal Medya & İçerik', iconName: 'IconMessage', color: '#0369A1' },
      { name: 'Performans Medya & SEO', iconName: 'IconSprint', color: '#059669' },
      { name: 'PR & Etkinlik', iconName: 'IconBell', color: '#DC2626' },
      { name: 'Web / Dijital Geliştirme', iconName: 'IconColumns', color: '#0078D4' },
      { name: 'Finans & İK', iconName: 'IconBuilding', color: '#475569' },
    ],
    roles: buildBaseRoles({
      C_LEVEL: 'Ajans Başkanı / Yönetici Ortak',
      DIRECTOR: 'Kreatif Direktör / Group Head',
      DEPT_MANAGER: 'Account / Departman Direktörü',
      TEAM_LEADER: 'Sanat Yönetmeni / Takım Lideri',
      SENIOR: 'Kıdemli Kreatif / Uzman',
      MEMBER: 'Tasarımcı / Metin Yazarı / Uzman',
      JUNIOR: 'Junior Kreatif / Asistan',
      INTERN: 'Stajyer / Intern',
    }),
  },
  {
    key: 'construction_architecture',
    label: 'İnşaat & Mimarlık',
    shortLabel: 'İnşaat',
    description: 'Mimari proje, statik/MEP, şantiye, hakediş, satın alma ve İSG birimleri.',
    iconName: 'IconBuilding',
    color: '#D97706',
    departments: [
      { name: 'Mimari & Tasarım', iconName: 'IconEdit', color: '#D97706' },
      { name: 'Statik & Mühendislik', iconName: 'IconLayers', color: '#0078D4' },
      { name: 'MEP (Mekanik-Elektrik)', iconName: 'IconSliders', color: '#0F766E' },
      { name: 'Şantiye Yönetimi', iconName: 'IconBuilding', color: '#475569' },
      { name: 'Proje Planlama & Hakediş', iconName: 'IconCalendar', color: '#7C3AED' },
      { name: 'Satın Alma & Taşeron', iconName: 'IconBriefcase', color: '#0369A1' },
      { name: 'Kalite & İSG', iconName: 'IconShield', color: '#DC2626' },
      { name: 'Ruhsat & Hukuk', iconName: 'IconLock', color: '#475569' },
      { name: 'Satış & Gayrimenkul', iconName: 'IconTarget', color: '#059669' },
      { name: 'Finans & Muhasebe', iconName: 'IconFolder', color: '#0369A1' },
      { name: 'İnsan Kaynakları', iconName: 'IconUsers', color: '#059669' },
    ],
    roles: buildBaseRoles({
      C_LEVEL: 'Genel Müdür / Yönetim Kurulu Üyesi',
      DIRECTOR: 'Proje Direktörü',
      DEPT_MANAGER: 'Şantiye Şefi / Departman Müdürü',
      TEAM_LEADER: 'Saha Şefi / Takım Lideri',
      SENIOR: 'Kıdemli Mimar / Mühendis',
      MEMBER: 'Mimar / Saha Mühendisi',
      JUNIOR: 'Tekniker / Asistan',
      INTERN: 'Stajyer Mimar / Mühendis',
    }),
  },
  {
    key: 'healthcare_pharma',
    label: 'Sağlık, Klinik & İlaç',
    shortLabel: 'Sağlık',
    description: 'Tıbbi hizmetler, hemşirelik, laboratuvar, eczacılık, regülasyon ve hasta kabul.',
    iconName: 'IconShield',
    color: '#059669',
    departments: [
      { name: 'Tıbbi Hizmetler / Hekimler', iconName: 'IconShield', color: '#059669' },
      { name: 'Hemşirelik & Bakım', iconName: 'IconUsers', color: '#0F766E' },
      { name: 'Laboratuvar & Görüntüleme', iconName: 'IconEye', color: '#0078D4' },
      { name: 'Eczacılık & Medikal Tedarik', iconName: 'IconLayers', color: '#7C3AED' },
      { name: 'Kalite, Akreditasyon & Regülasyon', iconName: 'IconCheckCheck', color: '#0369A1' },
      { name: 'Ar-Ge & Klinik Araştırma', iconName: 'IconSprint', color: '#DB2777' },
      { name: 'Hasta Kabul & Deneyim', iconName: 'IconMessage', color: '#D97706' },
      { name: 'Bilgi Teknolojileri (HBYS)', iconName: 'IconSliders', color: '#475569' },
      { name: 'Finans & Sigorta / Provizyon', iconName: 'IconBriefcase', color: '#0078D4' },
      { name: 'İnsan Kaynakları', iconName: 'IconUsers', color: '#059669' },
    ],
    roles: buildBaseRoles({
      C_LEVEL: 'Genel Müdür / Başhekim',
      DIRECTOR: 'Tıbbi / Klinik Direktör',
      DEPT_MANAGER: 'Birim Sorumlusu / Başhemşire',
      TEAM_LEADER: 'Sorumlu Uzman / Ekip Lideri',
      SENIOR: 'Kıdemli Uzman / Doktor',
      MEMBER: 'Uzman / Sağlık Personeli',
      JUNIOR: 'Klinik Asistan / Destek',
      INTERN: 'Stajyer / İntörn',
    }),
  },
  {
    key: 'education_academy',
    label: 'Eğitim & Akademi',
    shortLabel: 'Eğitim',
    description: 'Akademik kadro, müfredat, öğrenci işleri, rehberlik, ölçme ve kampüs.',
    iconName: 'IconFeature',
    color: '#7C3AED',
    departments: [
      { name: 'Akademik Kadro / Eğitmenler', iconName: 'IconFeature', color: '#7C3AED' },
      { name: 'Müfredat & İçerik Geliştirme', iconName: 'IconEdit', color: '#0078D4' },
      { name: 'Öğrenci İşleri & Kayıt', iconName: 'IconUsers', color: '#0F766E' },
      { name: 'Rehberlik & Danışmanlık', iconName: 'IconMessage', color: '#059669' },
      { name: 'Ölçme & Değerlendirme', iconName: 'IconCheckCheck', color: '#D97706' },
      { name: 'Bilgi İşlem / LMS', iconName: 'IconSliders', color: '#0369A1' },
      { name: 'Pazarlama & Kurumsal İletişim', iconName: 'IconBell', color: '#DB2777' },
      { name: 'İdari İşler & Kampüs', iconName: 'IconBuilding', color: '#475569' },
      { name: 'Finans & İK', iconName: 'IconBriefcase', color: '#475569' },
    ],
    roles: buildBaseRoles({
      C_LEVEL: 'Kurucu Temsilcisi / Genel Müdür',
      DIRECTOR: 'Akademik Direktör / Dekan',
      DEPT_MANAGER: 'Bölüm Başkanı / Müdür',
      TEAM_LEADER: 'Zümre Başkanı / Koordinatör',
      SENIOR: 'Kıdemli Eğitmen / Uzman',
      MEMBER: 'Eğitmen / Uzman',
      JUNIOR: 'Öğretim Asistanı',
      INTERN: 'Stajyer Eğitmen',
    }),
  },
  {
    key: 'finance_consulting_legal',
    label: 'Finans, Danışmanlık & Hukuk',
    shortLabel: 'Finans/Hukuk',
    description: 'Finansal danışmanlık, denetim, hukuk, uyum, muhasebe ve kurumsal satış.',
    iconName: 'IconBriefcase',
    color: '#1E40AF',
    departments: [
      { name: 'Finansal Danışmanlık', iconName: 'IconBriefcase', color: '#1E40AF' },
      { name: 'Denetim & Risk', iconName: 'IconShield', color: '#DC2626' },
      { name: 'Hukuk & Sözleşmeler', iconName: 'IconLock', color: '#475569' },
      { name: 'Uyum (Compliance)', iconName: 'IconCheckCheck', color: '#059669' },
      { name: 'Muhasebe & Vergi', iconName: 'IconLayers', color: '#0078D4' },
      { name: 'Müşteri İlişkileri & İş Geliştirme', iconName: 'IconTarget', color: '#0F766E' },
      { name: 'Araştırma & Analiz', iconName: 'IconSearch', color: '#7C3AED' },
      { name: 'Bilgi Güvenliği & BT', iconName: 'IconSliders', color: '#0369A1' },
      { name: 'İnsan Kaynakları & İdari İşler', iconName: 'IconUsers', color: '#D97706' },
    ],
    roles: buildBaseRoles({
      C_LEVEL: 'Yönetici Ortak / Genel Müdür',
      DIRECTOR: 'Direktör / Kıdemli Ortak',
      DEPT_MANAGER: 'Müdür / Baş Danışman',
      TEAM_LEADER: 'Ekip Lideri / Kıdemli Avukat',
      SENIOR: 'Kıdemli Danışman / Uzman',
      MEMBER: 'Danışman / Analist / Avukat',
      JUNIOR: 'Junior Analist / Asistan',
      INTERN: 'Stajyer',
    }),
  },
  {
    key: 'logistics_tourism',
    label: 'Lojistik, Taşımacılık & Turizm',
    shortLabel: 'Lojistik/Turizm',
    description: 'Operasyon, filo, gümrük, depo, rezervasyon, misafir hizmetleri ve acente.',
    iconName: 'IconLink',
    color: '#0369A1',
    departments: [
      { name: 'Operasyon & Planlama', iconName: 'IconCalendar', color: '#0078D4' },
      { name: 'Filo & Taşıma Yönetimi', iconName: 'IconLink', color: '#0369A1' },
      { name: 'Gümrük & Dış Ticaret', iconName: 'IconLock', color: '#475569' },
      { name: 'Depo & Dağıtım', iconName: 'IconFolder', color: '#D97706' },
      { name: 'Rezervasyon & Bilet', iconName: 'IconCheckCheck', color: '#0F766E' },
      { name: 'Misafir / Müşteri Hizmetleri', iconName: 'IconMessage', color: '#059669' },
      { name: 'Satış & Acente İlişkileri', iconName: 'IconBriefcase', color: '#7C3AED' },
      { name: 'Finans & Sigorta', iconName: 'IconShield', color: '#475569' },
      { name: 'BT & İK', iconName: 'IconUsers', color: '#0078D4' },
    ],
    roles: buildBaseRoles({
      C_LEVEL: 'Genel Müdür / COO',
      DIRECTOR: 'Operasyon Direktörü',
      DEPT_MANAGER: 'Bölge / Filo / Depo Müdürü',
      TEAM_LEADER: 'Operasyon Şefi / Takım Lideri',
      SENIOR: 'Kıdemli Operasyon Uzmanı',
      MEMBER: 'Operasyon / Müşteri Uzmanı',
      JUNIOR: 'Saha Asistanı / Destek',
      INTERN: 'Stajyer',
    }),
  },
  {
    key: 'general_custom',
    label: 'Genel Şirket / Özel Yapı',
    shortLabel: 'Genel',
    description: 'Standart kurumsal departmanlarla başlayıp kendi özel yapınızı oluşturun.',
    iconName: 'IconBuilding',
    color: '#475569',
    departments: [
      { name: 'Yönetim', iconName: 'IconShield', color: '#0F172A' },
      { name: 'Operasyon', iconName: 'IconLayers', color: '#0078D4' },
      { name: 'Satış', iconName: 'IconBriefcase', color: '#0F766E' },
      { name: 'Pazarlama', iconName: 'IconTarget', color: '#DB2777' },
      { name: 'Teknoloji', iconName: 'IconSliders', color: '#7C3AED' },
      { name: 'İnsan Kaynakları', iconName: 'IconUsers', color: '#059669' },
      { name: 'Finans & Muhasebe', iconName: 'IconBuilding', color: '#475569' },
      { name: 'Hukuk', iconName: 'IconLock', color: '#DC2626' },
      { name: 'Müşteri Destek', iconName: 'IconMessage', color: '#0369A1' },
    ],
    roles: buildBaseRoles(),
  },
];

const SECTOR_PRESET_MAP = new Map(SECTOR_PRESETS.map((p) => [p.key, p]));

function getPresetByKey(key) {
  if (!key || typeof key !== 'string') return SECTOR_PRESET_MAP.get('general_custom');
  return SECTOR_PRESET_MAP.get(key.trim().toLowerCase()) || SECTOR_PRESET_MAP.get('general_custom');
}

function isValidCompanyType(key) {
  return typeof key === 'string' && SECTOR_PRESET_MAP.has(key.trim().toLowerCase());
}

function normalizeDeptName(raw) {
  return String(raw || '')
    .trim()
    .toLocaleLowerCase('tr-TR')
    .replace(/\s+/g, ' ');
}

function listPresetsForClient() {
  return SECTOR_PRESETS.map((p) => ({
    key: p.key,
    label: p.label,
    shortLabel: p.shortLabel,
    description: p.description,
    iconName: p.iconName,
    color: p.color,
    departmentCount: p.departments.reduce((sum, d) => sum + 1 + (Array.isArray(d.children) ? d.children.length : 0), 0),
    departments: p.departments,
    roles: p.roles.map((r) => ({
      code: r.code,
      name: r.name,
      hierarchyLevel: r.hierarchyLevel,
      scopeType: r.scopeType,
      isPatron: r.isPatron,
      isProtected: r.isProtected,
      color: r.color,
      description: r.description,
    })),
  }));
}

function seedOrganizationPresets(database, orgId, companyTypeKey, { onlyMissing = false } = {}) {
  const preset = getPresetByKey(companyTypeKey);
  let createdDepartments = 0;
  let createdRoles = 0;

  // Update organization CompanyType / CompanyTypeLabel
  database.prepare(`
    UPDATE Organizations
    SET CompanyType = ?, CompanyTypeLabel = ?
    WHERE Id = ?
  `).run(preset.key, preset.label, orgId);

  const findDeptStmt = database.prepare(`
    SELECT Id FROM Departments
    WHERE OrganizationId = ? AND NormalizedName = ? AND COALESCE(ParentDepartmentId, 0) = COALESCE(?, 0)
  `);
  const insDeptStmt = database.prepare(`
    INSERT INTO Departments (OrganizationId, Name, NormalizedName, ParentDepartmentId, IconName, Color, IsSystemPreset, IsArchived, SortOrder, CreatedAt)
    VALUES (?, ?, ?, ?, ?, ?, 1, 0, ?, datetime('now'))
  `);

  let sortOrder = 10;
  for (const dept of preset.departments) {
    const normName = normalizeDeptName(dept.name);
    let existing = findDeptStmt.get(orgId, normName, null);
    let parentId = existing ? Number(existing.Id) : null;
    if (!existing) {
      const r = insDeptStmt.run(orgId, dept.name, normName, null, dept.iconName || 'IconFolder', dept.color || preset.color, sortOrder);
      parentId = Number(r.lastInsertRowid);
      createdDepartments += 1;
    }
    sortOrder += 10;
    if (Array.isArray(dept.children) && parentId) {
      let childOrder = 10;
      for (const child of dept.children) {
        const cNorm = normalizeDeptName(child.name);
        const existingChild = findDeptStmt.get(orgId, cNorm, parentId);
        if (!existingChild) {
          insDeptStmt.run(orgId, child.name, cNorm, parentId, child.iconName || 'IconHash', child.color || dept.color || preset.color, childOrder);
          createdDepartments += 1;
        }
        childOrder += 10;
      }
    }
  }

  const findRoleByCode = database.prepare('SELECT Id FROM RoleDefinitions WHERE OrganizationId = ? AND Code = ?');
  const findRoleByName = database.prepare('SELECT Id FROM RoleDefinitions WHERE OrganizationId = ? AND lower(Name) = lower(?)');
  const insRoleStmt = database.prepare(`
    INSERT INTO RoleDefinitions (OrganizationId, Name, Code, HierarchyLevel, ScopeType, IsPatron, IsProtected, Color, Description, DefaultPermissionsJson, CreatedAt)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
  `);

  for (const role of preset.roles) {
    const existing = findRoleByCode.get(orgId, role.code) || findRoleByName.get(orgId, role.name);
    if (!existing) {
      insRoleStmt.run(
        orgId,
        role.name,
        role.code,
        role.hierarchyLevel,
        role.scopeType,
        role.isPatron ? 1 : 0,
        role.isProtected ? 1 : 0,
        role.color,
        role.description,
        JSON.stringify(role.defaultPermissions || DEFAULT_MEMBER_PERMS)
      );
      createdRoles += 1;
    } else if (!onlyMissing && role.code === 'PATRON') {
      database.prepare(`
        UPDATE RoleDefinitions
        SET HierarchyLevel = 100, ScopeType = 'COMPANY', IsPatron = 1, IsProtected = 1
        WHERE Id = ? AND OrganizationId = ?
      `).run(existing.Id, orgId);
    }
  }

  return {
    preset,
    createdDepartments,
    createdRoles,
  };
}

module.exports = {
  SECTOR_PRESETS,
  getPresetByKey,
  isValidCompanyType,
  normalizeDeptName,
  listPresetsForClient,
  seedOrganizationPresets,
  DEFAULT_PATRON_PERMS,
  DEFAULT_EXEC_PERMS,
  DEFAULT_MANAGER_PERMS,
  DEFAULT_LEADER_PERMS,
  DEFAULT_SENIOR_PERMS,
  DEFAULT_MEMBER_PERMS,
};
