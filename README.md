# Unasked

[![tests](https://github.com/cagri-yalcin/unasked/actions/workflows/tests.yml/badge.svg)](https://github.com/cagri-yalcin/unasked/actions/workflows/tests.yml)

**What can a Chrome extension gain in an update without Chrome asking you?**

You accept an extension once. When an update wants more, Chrome switches it off and asks you, but only if it has a new warning to show. Many powers have no warning, or one that is already covered by what you accepted. Those go through quietly.

**[Try it in your browser](https://cagri-yalcin.github.io/unasked/)**. Files are read on your computer and sent nowhere.

![An extension that may read every site, and the 13 powers its next update could add without a question](docs/demo.png)

## On the command line

You need Node.js 20.12 or newer. There is nothing else to install.

```
npx github:cagri-yalcin/unasked                    every extension installed on this computer
npx github:cagri-yalcin/unasked ext.crx            one extension
npx github:cagri-yalcin/unasked old.crx new.crx    what the update gained
```

```
Notes 1.1

1.0 -> 1.1: PASSES WITHOUT ASKING
  gained  cookies                             Read and change cookies, sign-in cookies included, on the sites it has
  gained  scripting                           Put code of its own into the pages of the sites it has
  gained  proxy                               Send the browser's traffic through a server it chooses
```

It looks in Chrome, Edge, Brave, Vivaldi and Chromium, and only reads. An extension can be a `.crx`, a `.zip`, a `manifest.json` or an unpacked folder.

If you make an extension, `--fail-on asks` stops a release that would switch it off for every user until they accept. `--fail-on silent` stops one that gains something quietly. `--json` gives the result to other programs. Exit codes: 0 fine, 1 stopped by `--fail-on`, 2 could not run.

It also lists what an extension already has although no warning named it. An extension that reads every site and controls your proxy shows the same single warning as one that only reads.

## What Chrome lets through

All of this was measured with real updates in Chromium 158 and checked again in 161.

| The extension has | The update adds | Chrome |
|---|---|---|
| every site | cookies, scripting, webRequest, tabs | says nothing |
| every site | proxy, tabCapture, pageCapture, webAuthenticationProxy | says nothing |
| every site | history, or debugger | asks |
| `example.com` | `example.net`, or `example.co.uk` | says nothing |
| `example.com` | `sub.example.com` | asks |
| history, dropped in one version | history again | says nothing |
| nothing | browsingData (delete history and cookies) | says nothing |
| tabs | webNavigation, topSites | says nothing |

The fourth line surprised me most: Chrome leaves the ending of a name out when it compares, whoever owns the other name.

## How it is checked

`bench/agree.py` makes up random extensions, packs and signs them, installs them in a real Chromium, serves the next versions from the same computer, and then asks the browser whether each one is still on. The tool has to have said the same beforehand.

In the largest run so far it agreed on all 2,871 updates (849 passed silently, 2,022 made Chrome ask) and, separately, on the warning texts of 100,000 manifests.

Every push does it again with new random extensions, on Linux. To run it yourself (it writes to `/usr/share/chromium/extensions` and cleans up):

```
pip install playwright cryptography && playwright install chromium
python bench/agree.py --histories 300
```

## Limits

- It says what an extension *could* do, not what it does. The Chrome Web Store reviews updates, and a new permission can have a good reason.
- It reads the manifest, not the code.
- The rules are Chromium's. Edge and Brave are built on it, but were not measured. Firefox has its own rules.
- A change of home page or search engine (`chrome_settings_overrides`) is not judged, because Chrome applies it on Windows and macOS only and the measuring runs on Linux.
- After Chrome has asked, the tool goes on as if you had accepted. That step was not measured, because only a person can accept.
- Extensions installed by an administrator are accepted for you and are never asked about.

## Before this

Chrome documents that [some warnings hide others](https://developer.chrome.com/docs/extensions/develop/concepts/permission-warnings), and its [Extension Update Testing Tool](https://github.com/GoogleChromeLabs/extension-update-testing-tool) lets developers try one update by hand. Many sites list the permissions an extension has today. This one answers what it could have tomorrow.

The endings of names come from the [Public Suffix List](https://publicsuffix.org) (MPL 2.0). The fonts are Bricolage Grotesque and Kalam (OFL).

## Türkçe özet

Bir Chrome uzantısını kurarken izinleri bir kez onaylarsın. Unasked, o uzantının sonraki güncellemede **sana sorulmadan** hangi yetkileri alabileceğini gösterir. Örneğin her siteyi okuyabilen bir uzantı, çerezlere erişmeyi ve internet trafiğini başka bir sunucudan geçirmeyi hiçbir uyarı çıkmadan ekleyebilir. Sayfaya uzantı dosyasını bırakman yeterli, dosya hiçbir yere gönderilmez. Komut satırı sürümü bilgisayarında kurulu bütün uzantıları tek seferde inceler. Kurallar, gerçek Chromium'da yapılan gerçek güncellemelerle karşılaştırılarak doğrulandı.

## Licence

MIT. Developed with Claude (AI) by İbrahim Çağrı Yalçın. Not connected with Google.
