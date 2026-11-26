# Lernaean Hydra -> Software bug

Result: **REACHED** in 8 hops. Kane refuted 1 hallucinated link(s).
Kane credits: 168.96. Planner cost: $0.06.
Route certificate: **PROVEN** (authored green, then replayed green with no LLM and no heal) - `.testmuai/tests/route-lernaean-hydra-to-software-bug_test.md`

## Path walked by Kane

| # | On page | Agent clicked | Agent expected | Landed on | Kane run |
|---|---|---|---|---|---|
| 1 | Lernaean Hydra | "Greek mythology" | Greek mythology | Greek mythology | [137.3s](https://test-manager.lambdatest.com/projects/01M8BPWSAS3DVB68J1W742QZHJ/test-cases/01M8BV7620DRY1K3K71QN6QSXE/dashboard/share/US_O9I9V3BON6CV2ZA4JEV10GBZSQ989TA8RWYYL3S2IISAA1ACZI7HLAE5FLYEA8X5?type=summary&agentView=true&fqdn=summary-page) |
| 2 | Greek mythology | "Ancient Greece" | Ancient Greece | Ancient Greece | [114.9s](https://test-manager.lambdatest.com/projects/01M8BPWSAS3DVB68J1W742QZHJ/test-cases/01M8BVCZB2386ANKV0CBCYF8TQ/dashboard/share/US_GN3PKW1C8DMJLCYA38VJ2Y6T8ZQHP5QXQHFQ8L88L7FEWUJT4YTYRRMW82TFI0KJ?type=summary&agentView=true&fqdn=summary-page) |
| 3 | Ancient Greece | "mathematics" | Mathematics | Ancient Greek mathematics **(drift)** | [104.4s](https://test-manager.lambdatest.com/projects/01M8BPWSAS3DVB68J1W742QZHJ/test-cases/01M8BVHSTASFN59VHSW704XHZ4/dashboard/share/US_2ETGXKWHV9YHYG9XJ1JG4GHD1QXAJ9OHN54TDN19K9A9TOYCURVP4N1CWI28WO34?type=summary&agentView=true&fqdn=summary-page) |
| 4 | Ancient Greek mathematics | "mathematics" | Mathematics | History of mathematics **(drift)** | [204.6s](https://test-manager.lambdatest.com/projects/01M8BPWSAS3DVB68J1W742QZHJ/test-cases/01M8BVP741C0VV54GS2YF419NZ/dashboard/share/US_A491HOOB9OLY6XSKC46COCRRM1OZI2EW1JKURAO672XGDLQP953570ILKT87IX2R?type=summary&agentView=true&fqdn=summary-page) |
| 5 | History of mathematics | "computer science" | Computer science | Computer science | [183.7s](https://test-manager.lambdatest.com/projects/01M8BPWSAS3DVB68J1W742QZHJ/test-cases/01M8BVXXW7MNZW20MC68463GVA/dashboard/share/US_INCFAH9VEKTPOFB8VKCIS8N95YM84M31EZ0QC7ADE1T5YPU8ESEOOXWA921SWJVV?type=summary&agentView=true&fqdn=summary-page) |
| 6 | Computer science | "software engineering" | Software engineering | Software engineering | [117.6s](https://test-manager.lambdatest.com/projects/01M8BPWSAS3DVB68J1W742QZHJ/test-cases/01M8BW55NCV5GTBYS39727JRZH/dashboard/share/US_NC95MSB6XTCDS4H1BFD3KLOTOQAI32Z9SDKTAPO9PFD5TOFIV1N62X1COHH98CSX?type=summary&agentView=true&fqdn=summary-page) |
| 7 | Software engineering | "software testing" | Software testing | Software testing | [121.3s](https://test-manager.lambdatest.com/projects/01M8BPWSAS3DVB68J1W742QZHJ/test-cases/01M8BWD46QTG5J6YDFQDN4D8H3/dashboard/share/US_92QJJNA75A4GMDKH8WP5EVU27NQ544DUU13E6Q4VN48U3A458UM9S10XMRNVIYWJ?type=summary&agentView=true&fqdn=summary-page) |
| 8 | Software testing | "software bugs" | Software bug | Software bug | [109.5s](https://test-manager.lambdatest.com/projects/01M8BPWSAS3DVB68J1W742QZHJ/test-cases/01M8BWM7A1JRBBJ9QRECWEMWZY/dashboard/share/US_30NBBT0WNIR4HC69IUSA5MVZZ37GRF1DDJJ30VOXI9EL9DHFAU7T9R5G9J6ZWD53?type=summary&agentView=true&fqdn=summary-page) |

## Hallucinations Kane caught

| On page | Agent claimed a link to | Kane said | Code | Run |
|---|---|---|---|---|
| Software engineering | "software bugs" | The run expected a “software bugs” link on the Software engineering article, but that link was not available in the article snapshot. | 750 | [run](https://test-manager.lambdatest.com/projects/01M8BPWSAS3DVB68J1W742QZHJ/test-cases/01M8BWA5F70RYE4V1V2NR37101/dashboard/share/US_AU1M3HBOJ8ZQCKDBL2MELBVBOJ4SI2BHA164R2P78SMAF98HJOWX99ZQPY5ORU9G?type=summary&agentView=true&fqdn=summary-page) |
