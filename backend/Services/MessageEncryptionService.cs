using System.Security.Cryptography;
using System.Text;

namespace Ashure.Backend.Services;

public readonly record struct EncryptedPayload(string Ciphertext, string Nonce, string Tag, int KeyVersion);

public interface IMessageEncryptionService
{
    int CurrentKeyVersion { get; }
    EncryptedPayload Encrypt(string plaintext, int organizationId);
    string Decrypt(string ciphertextBase64, string nonceBase64, string tagBase64, int organizationId, int keyVersion);
}

public class MessageEncryptionService : IMessageEncryptionService
{
    public const int NonceSizeBytes = 12; // 96-bit GCM nonce
    public const int TagSizeBytes = 16;   // 128-bit GCM auth tag
    private const int KeySizeBytes = 32;  // 256-bit AES key

    private readonly byte[] _key;
    public int CurrentKeyVersion { get; } = 1;

    public MessageEncryptionService(IConfiguration configuration, ILogger<MessageEncryptionService> logger, IHostEnvironment env)
    {
        var raw = (Environment.GetEnvironmentVariable("MESSAGE_ENCRYPTION_KEY")
                   ?? configuration["MESSAGE_ENCRYPTION_KEY"]
                   ?? string.Empty).Trim();

        if (!string.IsNullOrEmpty(raw))
        {
            byte[] decoded;
            try
            {
                decoded = Convert.FromBase64String(raw);
            }
            catch (FormatException ex)
            {
                throw new InvalidOperationException("MESSAGE_ENCRYPTION_KEY geçerli bir Base64 dizesi olmalıdır.", ex);
            }

            if (decoded.Length != KeySizeBytes)
            {
                throw new InvalidOperationException(
                    $"MESSAGE_ENCRYPTION_KEY tam olarak {KeySizeBytes} byte (256-bit) olmalıdır; şu anki uzunluk: {decoded.Length} byte.");
            }

            _key = decoded;
            return;
        }

        if (!env.IsDevelopment())
        {
            throw new InvalidOperationException(
                "MESSAGE_ENCRYPTION_KEY ortam değişkeni üretim ortamında zorunludur (Base64 kodlu 32 byte).");
        }

        logger.LogWarning(
            "MESSAGE_ENCRYPTION_KEY tanımlı değil; geliştirme ortamında bellek içi geçici 256-bit anahtar üretildi.");
        _key = RandomNumberGenerator.GetBytes(KeySizeBytes);
    }

    public EncryptedPayload Encrypt(string plaintext, int organizationId)
    {
        var nonce = RandomNumberGenerator.GetBytes(NonceSizeBytes);
        var plaintextBytes = Encoding.UTF8.GetBytes(plaintext);
        var ciphertext = new byte[plaintextBytes.Length];
        var tag = new byte[TagSizeBytes];
        var aad = Encoding.UTF8.GetBytes($"org:{organizationId}");

        using var aesGcm = new AesGcm(_key, TagSizeBytes);
        aesGcm.Encrypt(nonce, plaintextBytes, ciphertext, tag, aad);

        return new EncryptedPayload(
            Convert.ToBase64String(ciphertext),
            Convert.ToBase64String(nonce),
            Convert.ToBase64String(tag),
            CurrentKeyVersion
        );
    }

    public string Decrypt(string ciphertextBase64, string nonceBase64, string tagBase64, int organizationId, int keyVersion)
    {
        _ = keyVersion; // Reserved for multi-version key rotation ring
        if (string.IsNullOrEmpty(ciphertextBase64) || string.IsNullOrEmpty(nonceBase64) || string.IsNullOrEmpty(tagBase64))
        {
            throw new CryptographicException("Şifreli mesaj veya bütünlük etiketi eksik.");
        }

        var ciphertext = Convert.FromBase64String(ciphertextBase64);
        var nonce = Convert.FromBase64String(nonceBase64);
        var tag = Convert.FromBase64String(tagBase64);

        if (nonce.Length != NonceSizeBytes || tag.Length != TagSizeBytes)
        {
            throw new CryptographicException("Geçersiz nonce veya authentication tag uzunluğu.");
        }

        var plaintext = new byte[ciphertext.Length];
        var aad = Encoding.UTF8.GetBytes($"org:{organizationId}");

        using var aesGcm = new AesGcm(_key, TagSizeBytes);
        aesGcm.Decrypt(nonce, ciphertext, tag, plaintext, aad);

        return Encoding.UTF8.GetString(plaintext);
    }
}
