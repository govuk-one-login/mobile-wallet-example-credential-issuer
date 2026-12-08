# Multi-arch (amd64 + arm64) JDK image. The gradle:*-jdk17-noble images have no arm64 build,
# so use a plain JDK and let the Gradle wrapper (./gradlew) download Gradle.
FROM eclipse-temurin:17-jdk-noble@sha256:1f007816337aa8825999d48a14f2891baee0a52fafe572c17d0b88ddb4163158 AS build

WORKDIR /app
COPY src/ src/
COPY build.gradle settings.gradle gradlew gradlew.bat config.yml ./
COPY gradle/ gradle/
RUN ./gradlew installDist

FROM eclipse-temurin:25-jre-alpine@sha256:69c2a26e9894016e274c880fa542956d005b3755f84db765145185e87405bd89

RUN apk update && apk upgrade

RUN addgroup -S nonroot \
    && adduser -S nonroot -G nonroot

WORKDIR /app
COPY --from=build /app/build/install/example-credential-issuer/lib/ /app/lib/
COPY --from=build /app/config.yml /app/config.yml

RUN chown -R nonroot:nonroot /app
USER nonroot

EXPOSE 8080
# -XX:-UseBASE64Intrinsics: mitigation for CVE-2026-114938 (Java4Shell); disables the vulnerable AVX-512 Base64 intrinsic.
# Remove once the base image ships a fixed JDK.
CMD ["java", "-XX:-UseBASE64Intrinsics", "-cp", "lib/*", "uk.gov.di.mobile.wallet.cri.ExampleCriApp", "server", "config.yml"]
