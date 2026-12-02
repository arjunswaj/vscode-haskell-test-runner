# vscode-haskell-test-runner development container
FROM node:26.14.0-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    git \
    openssh-client \
    tmux \
    ripgrep \
    less \
    unzip \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

ARG NPM_VERSION=12.2.3
RUN npm install -g "npm@${NPM_VERSION}" && npm cache clean --force

ENV LANG=C.UTF-8

WORKDIR /workspace

CMD ["/bin/bash"]
