FROM mcr.microsoft.com/dotnet/sdk:10.0.402@sha256:747cbade5bfd918a175ac32f8f1d931edec2c7d0d5397a3de72eaef1ac1f66d2 AS build
WORKDIR /repo
COPY global.json Directory.Build.props Directory.Packages.props ./
COPY src/backend/transport/ src/backend/transport/
COPY contracts/events/ contracts/events/
COPY src/backend/services/Appeals/ src/backend/services/Appeals/
RUN dotnet restore src/backend/services/Appeals/Appeals.Api/Appeals.Api.csproj --locked-mode
RUN dotnet publish src/backend/services/Appeals/Appeals.Api/Appeals.Api.csproj --no-restore -c Release -o /app

FROM mcr.microsoft.com/dotnet/aspnet:10.0.16@sha256:48d998547a4ababd526e52f9d11420393ca8671648025978813ec7f46feae8b4
WORKDIR /app
COPY --from=build /app ./
COPY infra/compose/appeals-entrypoint.sh /app/entrypoint.sh
ENTRYPOINT ["sh", "/app/entrypoint.sh"]
