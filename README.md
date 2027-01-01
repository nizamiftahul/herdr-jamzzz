# herdr-jamzzz

Konfigurasi dan kustomisasi Herdr untuk setup `jamzzz`: tema, layout, dan mod.

## Isi repo

- `mods/inbox/` — Inbox GitHub: daftar issue/PR per project, filter project, rekomendasi issue berikutnya, detail + komentar, aksi worktree, dan strip pemakaian Codex (`codex_usage.py`).
- `mods/sheet-tabs-inbox/` — varian tab bar untuk layout `jamzzz` (judul dan ikon tab Inbox).
- `mods/sheet-side-edited/` — clone personal sidebar: pengelompokan worktree per repo, status CI/agent, subagent, pesan per worktree, dan hapus worktree.
- `mods/worktree-edited/` — clone personal kelola worktree: buat, buka, hapus, bersihkan worktree lama, pilih agent, dan tutup space/agent saat worktree dihapus.
- `mods/files-edited/` — clone personal panel Files dengan tombol **Open in VS Code**.
- `mods/new-menu-edited/` — clone personal menu tambah item/space/worktree.
- `mods/menu-edited/` — clone personal menu klik kanan terminal.
- `themes/jamz.json` — tema terminal warna krem/cokelat.
- `layouts/jamzzz.json` + `layouts/.state/jamzzz.json` — layout utama jamzzz.
- `settings.json` — pengaturan aplikasi.

## Cara pasang

Prasyarat:

- Herdr sudah terpasang dan `~/.config/herdr-app` sudah ada.
- `gh` sudah login (`gh auth login`) untuk fitur GitHub di Inbox.
- `python3` untuk `codex_usage.py` (opsional; tanpa itu pill Codex menampilkan error).
- `code` (VS Code) untuk tombol **Open in VS Code** (opsional).
- `git` untuk fitur worktree.

Backup konfigurasi lama, lalu salin repo ke `~/.config/herdr-app`:

```bash
cp -a ~/.config/herdr-app ~/.config/herdr-app.backup
git clone https://github.com/nizamiftahul/herdr-jamzzz.git /tmp/herdr-jamzzz
cp -a /tmp/herdr-jamzzz/. ~/.config/herdr-app/
rm -rf /tmp/herdr-jamzzz
```

Setelah itu restart Herdr, lalu aktifkan layout `jamzzz` (misalnya lewat pengaturan layout atau `herdr-app do layout.switch --name jamzzz`).

## Tidak disertakan

File runtime dan data lokal sengaja di-ignore lewat `.gitignore`:

- `shared.json`, `data/`, `telemetry/`, `*.sock`, `view.json`, `window.json`, `seen.json`
- `installed.json`, `keys.json`, `update-notes*`, `icons/`, `frame/`
- `AGENTS.md`, `herdr.d.ts`, `gpui-kit.d.ts`, `mods/**/jsconfig.json`
- mod, layout, state layout, dan tema bawaan Herdr (dipulihkan/dikelola aplikasi)

Kustomisasi mod disimpan sebagai mod personal/clone (`worktree-edited`, `new-menu-edited`, `sheet-side-edited`, `files-edited`, `menu-edited`, `inbox`, `sheet-tabs-inbox`), bukan dengan mengubah source shipped langsung. File pendukung bawaan aplikasi dibuat/dikelola oleh Herdr saat instalasi.
