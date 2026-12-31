#!/usr/bin/env bash
# Offline review only. Do not contact a running server, even on localhost.
printf '%s\n' 'HTTP smoke checks are disabled in this review branch. Run npm test locally.' >&2
exit 64
