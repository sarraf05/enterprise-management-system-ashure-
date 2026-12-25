# ASHURE .NET 8 Backend — Multi-Stage, Non-Root Production Dockerfile
FROM mcr.microsoft.com/dotnet/sdk:8.0 AS build
WORKDIR /src

COPY backend/Ashure.Backend.csproj backend/
RUN dotnet restore backend/Ashure.Backend.csproj

COPY backend/ backend/
WORKDIR /src/backend
RUN dotnet publish Ashure.Backend.csproj -c Release -o /app/publish --no-restore

FROM mcr.microsoft.com/dotnet/aspnet:8.0 AS runtime
WORKDIR /app

# Create non-root user and writable data directory for optional SQLite volume
RUN groupadd --system appgroup \
 && useradd --system --gid appgroup --create-home appuser \
 && mkdir -p /app/database \
 && chown -R appuser:appgroup /app

COPY --from=build --chown=appuser:appgroup /app/publish .

ENV ASPNETCORE_ENVIRONMENT=Production
ENV ASPNETCORE_URLS=http://+:8080

EXPOSE 8080
USER appuser

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -fsS http://127.0.0.1:8080/health/live || exit 1

ENTRYPOINT ["dotnet", "Ashure.Backend.dll"]
