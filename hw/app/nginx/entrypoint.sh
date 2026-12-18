#!/bin/sh
set -eu
: "${AI_API_KEY:?AI_API_KEY is required}"

# Literal map keys ignore case. Encode the key as hex escapes in a case-sensitive
# regex so punctuation in the secret cannot change the regex or nginx config.
key_pattern=$(printf '%s' "$AI_API_KEY" | od -An -v -tx1 | awk '{
    for (i = 1; i <= NF; i++) printf "\\x%s", $i
}')
(
    umask 077
    printf 'map $http_authorization $hw_auth_ok {\n    default 0;\n    "~^Bearer %s$" 1;\n}\n' \
        "$key_pattern" > /etc/nginx/hw_key.conf
)
cp /etc/nginx/nginx.conf.template /etc/nginx/nginx.conf
exec "$@"
