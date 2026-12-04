# Multi-arch (amd64 + arm64) Gradle image; the alpine variant has no arm64 build.
# gradle:9.9.2-jdk17-noble was published without a linux/arm64 image, so the arm64 build runners pulled linux/arm/v7 and
# the build failed. 9.9.1 has arm64. The Gradle version that builds the app is set by gradle/wrapper (./gradlew), not this
# image. Move to a newer tag once it lists linux/arm64 (docker buildx imagetools inspect gradle:<tag>).
FROM gradle:9.9.1-jdk17-noble@sha256:d5558bca7fb34fe1b86c8ff6136885901c5562365accb49d8d2eff29ad69e496 AS build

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
