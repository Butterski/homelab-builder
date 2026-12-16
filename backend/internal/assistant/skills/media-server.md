name: media-server
title: Media server
description: Jellyfin or Plex with the *arr stack on a NAS or hypervisor, with storage sized for the library and transcoding planned.
---
Use this when the user wants to stream films, series or music at home.

1. Read the build. Find a host: a nas, or a minipc / server_v2 with details.server_profile "hypervisor". If there is none, add one (a nas when the user mainly wants storage, a minipc otherwise) and connect it to the switch.
2. Ask the size of the library if the user did not say it: ask_user with options such as "Under 2 TB", "2 to 8 TB", "8 to 20 TB", "More than 20 TB".
3. Services, each with add_vm and catalog_service_id from list_services:
   - Jellyfin (or Plex if the user prefers it) as type container;
   - Sonarr, Radarr, Prowlarr and a download client (qBittorrent) as containers;
   - set disk_gb for the guests that hold data: the library size on the media server's storage, about 100 to 500 GB for downloads.
4. Downloads and the library belong on the NAS. If the media server runs on another host, say in notes that it mounts the library from the NAS.
5. Transcoding: an Intel or AMD processor with integrated graphics handles a few streams. For more, or 4K, add a gpu component to the host (add_component type gpu) and say so in the media server's notes.
6. Raise details.storage of the NAS when the library does not fit.
7. One propose_changes call; then say which host runs what and how much storage it plans.
