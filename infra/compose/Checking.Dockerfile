FROM mcr.microsoft.com/dotnet/sdk:10.0.402@sha256:747cbade5bfd918a175ac32f8f1d931edec2c7d0d5397a3de72eaef1ac1f66d2 AS build
WORKDIR /repo
COPY src/backend/transport/ src/backend/transport/
COPY global.json Directory.Build.props Directory.Packages.props ./
COPY contracts/events/ contracts/events/
COPY src/backend/services/Checking/ src/backend/services/Checking/
RUN dotnet restore src/backend/services/Checking/Checking.Api/Checking.Api.csproj --locked-mode
RUN dotnet publish src/backend/services/Checking/Checking.Api/Checking.Api.csproj --no-restore -c Release -o /app

FROM mcr.microsoft.com/dotnet/aspnet:10.0.16@sha256:4377197d028aa12b767ac26a94b416109fc4cdda7c1c7658c2f761b4754229c7
WORKDIR /app
COPY --from=build /app ./
COPY infra/compose/checking-entrypoint.sh /app/entrypoint.sh
ENTRYPOINT ["sh", "/app/entrypoint.sh"]
