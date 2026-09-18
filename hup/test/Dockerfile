# syntax=docker/dockerfile:1
# Multi-stage integration test for hup. Build a stage with:
#   docker build --target <stage> -f hup/test/Dockerfile ./hup
# Stages: base -> from-scratch -> idempotent

FROM debian:stable AS base
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update -q \
 && apt-get install -y -q --no-install-recommends \
      curl ca-certificates sudo tar xz-utils unzip git \
 && rm -rf /var/lib/apt/lists/*
# root has passwordless sudo so hup's `sudo ...` calls work unattended.
RUN printf 'root ALL=(ALL:ALL) NOPASSWD:ALL\n' >/etc/sudoers.d/root-nopasswd \
 && chmod 0440 /etc/sudoers.d/root-nopasswd
RUN curl -fsSL https://deno.land/install.sh | sh -s -- -y
ENV PATH="/root/.deno/bin:/root/.cargo/bin:${PATH}"
WORKDIR /opt/hup
COPY . /opt/hup
# hup runs as root; default HOME=/root. cargo bin is added to PATH above.

FROM base AS from-scratch
# Priority stage: empty machine, no config. Real installs over the network.
RUN deno run -A /opt/hup/mod.ts --yes --disable nix
RUN deno run -A /opt/hup/test/assert.ts from-scratch

FROM base AS idempotent
# Seed via a first non-interactive run, then assert a clean second run.
RUN deno run -A /opt/hup/mod.ts --yes --disable nix \
 && deno run -A /opt/hup/mod.ts --yes --disable nix
RUN deno run -A /opt/hup/test/assert.ts idempotent
