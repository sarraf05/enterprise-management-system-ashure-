# ASHURE — Üretim Dağıtım ve Bulut Geçiş Kılavuzu

Bu kılavuz, ASHURE monorepo uygulamasının güvenli ve ölçeklenebilir bir üretim ortamına alınması için gerekli adımları özetler.

---

## 1. Zorunlu Ortam Değişkenleri

Üretim modunda (`NODE_ENV=production` veya `ASPNETCORE_ENVIRONMENT=Production`) aşağıdaki değişkenlerden herhangi biri eksik veya güvensiz/varsayılan bir değerse uygulama başlangıçta kontrollü şekilde durur (**fail-fast**):

| Değişken | Zorunluluk | Açıklama / Format |
| --- | --- | --- |
| `DATABASE_URL` | Üretimde Zorunlu | Veritabanı bağlantı dizesi (`Sqlite` için `Data Source=...`, `PostgreSQL` için `Host=...;Port=5432;Database=...;Username=...;Password=...`). |
| `MESSAGE_ENCRYPTION_KEY` | Üretimde Zorunlu | Kurumsal mesajlaşma (`Messages` / `MessageThreads`) için **tam 32 byte (256-bit) Base64** AES-256-GCM anahtarı. |
| `JWT_SECRET` | Üretimde Zorunlu | Oturum token imzalama anahtarı (**en az 32 byte** yüksek entropili rastgele değer; placeholder metinler reddedilir). |
| `ALLOWED_ORIGINS` | Üretimde Zorunlu | İzin verilen frontend origin listesi (virgülle ayrılmış, ör. `https://app.sirket.com`). Wildcard (`*`) kabul edilmez. |
| `VITE_API_URL` | Önerilen | Frontend build sırasında API taban adresi (aynı domain/proxy altında `/api`). |
| `DATABASE_PROVIDER` | İsteğe Bağlı | `Sqlite` (varsayılan) veya `PostgreSQL`. |

### Güvenli Anahtar Üretimi

```bash
# MESSAGE_ENCRYPTION_KEY (Base64 kodlu 32 byte)
openssl rand -base64 32

# JWT_SECRET (en az 32 byte)
openssl rand -base64 48
```

```csharp
// .NET 8 (C#) alternatifi
Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)); // MESSAGE_ENCRYPTION_KEY
Convert.ToBase64String(RandomNumberGenerator.GetBytes(48)); // JWT_SECRET
```

> **KRİTİK UYARI — `MESSAGE_ENCRYPTION_KEY` Yedekleme:**
> Bu anahtar veritabanındaki tüm şifreli mesaj konu başlıklarını ve içeriklerini çözebilen **tek** anahtardır. Anahtarı kaynak koduna, Git deposuna veya Docker imajına koymayın. Üretimde bir gizli anahtar kasasında (Azure Key Vault, AWS Secrets Manager, Google Secret Manager vb.) saklayın ve güvenli bir çevrimdışı yedeğini alın. Anahtar kaybolursa mevcut şifreli mesajlar **geri döndürülemez şekilde okunamaz** hale gelir.

---

## 2. Docker Compose ile Çalıştırma

1. Kök dizinde `.env` dosyasını oluşturun ve `.env.example` içindeki zorunlu değerleri doldurun.
2. Konteynerleri derleyip başlatın:

```bash
docker compose up -d --build
```

3. Sağlık uç noktalarını doğrulayın:

```bash
curl -fsS http://localhost:8080/health/live
curl -fsS http://localhost:8080/health/ready
```

Her iki konteyner (`backend` ve `frontend`) **non-root kullanıcı** ve **multi-stage build** ile çalışır.

---

## 3. PostgreSQL Geçiş Adımları (Çift Sağlayıcı)

Yerel geliştirme ve varsayılan önizleme ortamı SQLite (`database/azure_clone.db`) ile çalışır. Bulut PostgreSQL (Azure Database for PostgreSQL, Supabase, Neon, RDS, Cloud SQL) ortamına geçerken:

1. `backend/Ashure.Backend.csproj` dosyasına `Npgsql.EntityFrameworkCore.PostgreSQL` paketini ekleyin:
   ```bash
   dotnet add backend/Ashure.Backend.csproj package Npgsql.EntityFrameworkCore.PostgreSQL --version 8.0.10
   ```
2. `backend/Program.cs` içindeki `PostgreSQL` sağlayıcı bloğunda `options.UseNpgsql(rawConnectionString);` satırını etkinleştirin.
3. Ortam değişkenlerini ayarlayın:
   ```env
   DATABASE_PROVIDER=PostgreSQL
   DATABASE_URL=Host=<host>;Port=5432;Database=ashure;Username=<user>;Password=<pass>;SSL Mode=Require;Trust Server Certificate=true
   ```
4. EF Core migration'larını oluşturup hedef veritabanına uygulayın:
   ```bash
   dotnet ef migrations add InitialPostgres --project backend
   dotnet ef database update --project backend
   ```
5. `WorkItems`, `WorkItemDependencies`, `DailyProgressLogs`, `Notifications`, `MessageThreads`, `MessageParticipants`, `Messages`, `MessageMentions`, `Users` ve `AuditLogs` üzerindeki bileşik indekslerin oluştuğunu doğrulayın.

---

## 4. Üretim Güvenlik Kontrol Listesi

- TLS sonlandırma (HTTPS) ters proxy (Nginx / Cloudflare / Load Balancer) üzerinden zorunlu tutulmalıdır (`HSTS` ve `HttpsRedirection` üretim modunda aktiftir).
- `/api/*` yanıtlarında `no-store`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY` ve `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'` başlıkları aktiftir.
- `X-Trace-Id` yanıt başlığı ile istemci hataları sunucu günlükleriyle hassas veri sızdırmadan eşleştirilebilir.
- `database/*.db` dosyalarını ve `.env` yapılandırmalarını düzenli, şifreli olarak yedekleyin.
