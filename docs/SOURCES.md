# Sources and licences

AINA publishes only material whose licence allows reuse **and adaptation** (AINA summarises, groups and re-voices reports). The registry is `src/sources.js`; a source is fetched only when `enabled` is true **and** its licence record is complete (`name`, an `https` `url`, `adaptation: true`, a `recorded` date). `test/sources.test.js` fails if any enabled source lacks such a record, and `enabledSources()` refuses one even if a test were skipped.

Readers see the same list, with live fetch status, at **Sources and licences** in the app (`/#/sources`).

## Switched on

| Source | Kind | Type | Licence |
|---|---|---|---|
| U.S. Geological Survey — earthquakes M4.5+ (past day) | GeoJSON | Official data | Public domain: work of the U.S. federal government (17 U.S.C. §105). [USGS copyrights and credits](https://www.usgs.gov/information-policies-and-instructions/copyrights-and-credits) |
| NASA news releases | RSS | Direct from source | Public domain: U.S. federal government work. Pictures from this feed are used too. [NASA media guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/) |
| Federal Reserve press releases | RSS | Direct from source | Public domain: U.S. federal government work. [Disclaimer](https://www.federalreserve.gov/disclaimer.htm) |
| U.S. Bureau of Labor Statistics — latest releases | RSS | Official data | Public domain. [BLS copyright information](https://www.bls.gov/opub/copyright-information.htm) |
| National Institutes of Health news releases | RSS | Direct from source | Public domain. [NIH web policies](https://www.nih.gov/web-policies-notices) |
| U.S. Department of State press releases | RSS | Direct from source | Public domain. [State Department copyright information](https://www.state.gov/copyright-information/) |
| GOV.UK news and communications | Atom | Direct from source | [Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/) |
| Global Voices | RSS | Newsroom | [Creative Commons Attribution 3.0](https://globalvoices.org/about/global-voices-attribution-policy/) |
| Wikinews (English) | Atom | Newsroom | [Creative Commons Attribution 2.5](https://creativecommons.org/licenses/by/2.5/) |

Attribution is given under every story: publisher, link to the original report, publication time and the licence with a link.

Notes:

- Public-domain status covers the text of U.S. federal releases. Pictures in those releases can include third-party material; AINA uses pictures only from NASA's feed, and only those NASA serves in the feed itself. Review this if you add picture sources.
- OGL v3.0 excludes logos, personal data and third-party rights; AINA uses the text of GOV.UK announcements only.
- Global Voices and Wikinews require attribution, which AINA gives under each story. Neither licence is "NoDerivatives".
- These feed addresses were written from each publisher's public documentation. They could not be fetched from the environment AINA was built in. After the first run, check `/#/sources` or the editor console for any source whose last fetch failed.

## Listed but switched off

These are in the registry with `licence: null` and `enabled: false`:

| Source | Why it is off |
|---|---|
| BBC News, Reuters, Associated Press, The Guardian, NPR, Deutsche Welle, Al Jazeera | No licence on record that allows reuse and adaptation. |
| The Conversation | CC BY-ND: no adaptation allowed. |
| ProPublica | CC BY-NC-ND: no adaptation, non-commercial only. |

## Adding or switching on a source

1. Get the licence in writing (or the public licence page) and confirm it allows reuse **and adaptation** for your use.
2. Fill `licence` in `src/sources.js` with `name`, `url`, `adaptation: true` and `recorded` (the date you recorded it).
3. Set `type` (`official`, `data` or `newsroom`) and `owner` (sources with the same owner are not independent for "Confirmed").
4. Set `images: true` only if the licence covers the pictures in the feed.
5. Set `enabled: true`, run `npm test`, and record the change here.

Editors can remove any publisher at once from `/editor` or with `npm run editor -- block <sourceId>`; the public record notes that a publisher was removed without naming it.
