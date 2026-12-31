# The daemon's image of this fork, laid out as the official one but built from the package this
# checkout made instead of a published release's. The context is a folder that holds the unpacked
# package as kettu/:
#
#   docker build -f tools/fork/Dockerfile <folder>
#
# Everything below the package follows tools/daemon/Dockerfile's final stage; compare the two when
# a new upstream release is merged.

FROM node:24-bookworm-slim
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    ca-certificates curl git openssh-client procps ripgrep tini \
  && rm -rf /var/lib/apt/lists/*
COPY kettu /opt/kettu
RUN ln -s /opt/kettu/bin/kettu /usr/local/bin/kettu \
  && mkdir /workspace \
  && chown node:node /workspace

ENV KETTU_DIRECT_PORT=4567
ENV KETTU_DOCKER_IMAGE=1
ENV HOME=/home/node
USER node
WORKDIR /workspace
VOLUME /home/node
EXPOSE 4567
HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --retries=3 \
  CMD kettu status > /dev/null
ENTRYPOINT ["tini", "--", "kettu"]
CMD ["run"]
