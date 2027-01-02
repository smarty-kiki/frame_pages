#!/bin/bash

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"

# Caddy 直接静态托管 docs 目录：软链站点配置并 reload
ln -fs "$ROOT_DIR/config/frame_pages.Caddyfile" /etc/caddy/1.frame_pages.Caddyfile
/usr/sbin/service caddy reload

# supervisor 配置（当前为注释，无 program）：reread + update 同步增删
ln -fs "$ROOT_DIR/config/supervisor.conf" /etc/supervisor/conf.d/frame_page.conf
/usr/bin/supervisorctl reread
/usr/bin/supervisorctl update
