// The countries' telephone codes, to write a number as the whole world dials it (+233 24 123 4567), and the
// country a phone most likely is in, from its time zone or language setting (Africa/Douala: Cameroon; en-GH: Ghana).
'use strict';

// "ISO code, name, dialling code" (a few share a code: the United States and Canada, +1)
const LIST = `AF Afghanistan 93;AL Albania 355;DZ Algeria 213;AD Andorra 376;AO Angola 244;AG Antigua and Barbuda 1268;AR Argentina 54;AM Armenia 374;
AU Australia 61;AT Austria 43;AZ Azerbaijan 994;BS Bahamas 1242;BH Bahrain 973;BD Bangladesh 880;BB Barbados 1246;BY Belarus 375;BE Belgium 32;
BZ Belize 501;BJ Benin 229;BT Bhutan 975;BO Bolivia 591;BA Bosnia and Herzegovina 387;BW Botswana 267;BR Brazil 55;BN Brunei 673;BG Bulgaria 359;
BF Burkina Faso 226;BI Burundi 257;CV Cabo Verde 238;KH Cambodia 855;CM Cameroon 237;CA Canada 1;CF Central African Republic 236;TD Chad 235;
CL Chile 56;CN China 86;CO Colombia 57;KM Comoros 269;CG Congo 242;CD Congo (DRC) 243;CR Costa Rica 506;CI Côte d'Ivoire 225;HR Croatia 385;CU Cuba 53;
CY Cyprus 357;CZ Czechia 420;DK Denmark 45;DJ Djibouti 253;DM Dominica 1767;DO Dominican Republic 1809;EC Ecuador 593;EG Egypt 20;SV El Salvador 503;
GQ Equatorial Guinea 240;ER Eritrea 291;EE Estonia 372;SZ Eswatini 268;ET Ethiopia 251;FJ Fiji 679;FI Finland 358;FR France 33;GA Gabon 241;
GM Gambia 220;GE Georgia 995;DE Germany 49;GH Ghana 233;GR Greece 30;GD Grenada 1473;GT Guatemala 502;GN Guinea 224;GW Guinea-Bissau 245;GY Guyana 592;
HT Haiti 509;HN Honduras 504;HK Hong Kong 852;HU Hungary 36;IS Iceland 354;IN India 91;ID Indonesia 62;IR Iran 98;IQ Iraq 964;IE Ireland 353;
IL Israel 972;IT Italy 39;JM Jamaica 1876;JP Japan 81;JO Jordan 962;KZ Kazakhstan 7;KE Kenya 254;KI Kiribati 686;KW Kuwait 965;KG Kyrgyzstan 996;
LA Laos 856;LV Latvia 371;LB Lebanon 961;LS Lesotho 266;LR Liberia 231;LY Libya 218;LI Liechtenstein 423;LT Lithuania 370;LU Luxembourg 352;
MO Macao 853;MG Madagascar 261;MW Malawi 265;MY Malaysia 60;MV Maldives 960;ML Mali 223;MT Malta 356;MH Marshall Islands 692;MR Mauritania 222;
MU Mauritius 230;MX Mexico 52;FM Micronesia 691;MD Moldova 373;MC Monaco 377;MN Mongolia 976;ME Montenegro 382;MA Morocco 212;MZ Mozambique 258;
MM Myanmar 95;NA Namibia 264;NR Nauru 674;NP Nepal 977;NL Netherlands 31;NZ New Zealand 64;NI Nicaragua 505;NE Niger 227;NG Nigeria 234;
KP North Korea 850;MK North Macedonia 389;NO Norway 47;OM Oman 968;PK Pakistan 92;PW Palau 680;PS Palestine 970;PA Panama 507;PG Papua New Guinea 675;
PY Paraguay 595;PE Peru 51;PH Philippines 63;PL Poland 48;PT Portugal 351;PR Puerto Rico 1787;QA Qatar 974;RO Romania 40;RU Russia 7;RW Rwanda 250;
KN Saint Kitts and Nevis 1869;LC Saint Lucia 1758;VC Saint Vincent 1784;WS Samoa 685;SM San Marino 378;ST São Tomé and Príncipe 239;SA Saudi Arabia 966;
SN Senegal 221;RS Serbia 381;SC Seychelles 248;SL Sierra Leone 232;SG Singapore 65;SK Slovakia 421;SI Slovenia 386;SB Solomon Islands 677;SO Somalia 252;
ZA South Africa 27;KR South Korea 82;SS South Sudan 211;ES Spain 34;LK Sri Lanka 94;SD Sudan 249;SR Suriname 597;SE Sweden 46;CH Switzerland 41;
SY Syria 963;TW Taiwan 886;TJ Tajikistan 992;TZ Tanzania 255;TH Thailand 66;TL Timor-Leste 670;TG Togo 228;TO Tonga 676;TT Trinidad and Tobago 1868;
TN Tunisia 216;TR Türkiye 90;TM Turkmenistan 993;TV Tuvalu 688;UG Uganda 256;UA Ukraine 380;AE United Arab Emirates 971;GB United Kingdom 44;
US United States 1;UY Uruguay 598;UZ Uzbekistan 998;VU Vanuatu 678;VA Vatican City 39;VE Venezuela 58;VN Vietnam 84;YE Yemen 967;ZM Zambia 260;ZW Zimbabwe 263`;

// [{iso, name, code}], by name
const COUNTRIES = LIST.split(';').map((entry) => {
  const m = entry.trim().match(/^([A-Z]{2}) (.+) (\d+)$/);
  return {iso: m[1], name: m[2], code: m[3]};
});

// the country of a time zone (the phone's clock setting says where it is better than its language: many phones are
// set to US English anywhere)
const ZONES = `Abidjan CI;Accra GH;Addis_Ababa ET;Algiers DZ;Asmara ER;Bamako ML;Bangui CF;Banjul GM;Bissau GW;Blantyre MW;Brazzaville CG;
Bujumbura BI;Cairo EG;Casablanca MA;Conakry GN;Dakar SN;Dar_es_Salaam TZ;Djibouti DJ;Douala CM;Freetown SL;Gaborone BW;Harare ZW;Johannesburg ZA;
Juba SS;Kampala UG;Khartoum SD;Kigali RW;Kinshasa CD;Lagos NG;Libreville GA;Lome TG;Luanda AO;Lubumbashi CD;Lusaka ZM;Malabo GQ;Maputo MZ;Maseru LS;
Mbabane SZ;Mogadishu SO;Monrovia LR;Nairobi KE;Ndjamena TD;Niamey NE;Nouakchott MR;Ouagadougou BF;Porto-Novo BJ;Sao_Tome ST;Tripoli LY;Tunis TN;
Windhoek NA;London GB;Dublin IE;Paris FR;Berlin DE;Madrid ES;Rome IT;Lisbon PT;Brussels BE;Amsterdam NL;Zurich CH;Vienna AT;Stockholm SE;Oslo NO;
Copenhagen DK;Helsinki FI;Warsaw PL;Prague CZ;Budapest HU;Athens GR;Istanbul TR;Moscow RU;Kiev UA;Kyiv UA;Bucharest RO;New_York US;Chicago US;
Denver US;Los_Angeles US;Phoenix US;Anchorage US;Toronto CA;Vancouver CA;Mexico_City MX;Sao_Paulo BR;Buenos_Aires AR;Bogota CO;Lima PE;Santiago CL;
Caracas VE;Kolkata IN;Calcutta IN;Karachi PK;Dhaka BD;Dubai AE;Riyadh SA;Jakarta ID;Manila PH;Singapore SG;Shanghai CN;Hong_Kong HK;Tokyo JP;
Seoul KR;Sydney AU;Melbourne AU;Auckland NZ`;
const ZONE_COUNTRY = {};
for (const entry of ZONES.split(';')) {
  const [city, iso] = entry.trim().split(' ');
  ZONE_COUNTRY[city] = iso;
}

// The country a phone is most likely in: its time zone's ('Africa/Douala' -> 'CM'), else its language setting's
// ('en-GH' -> 'GH'), else the one given
function guess(language, fallback = 'GH', zone = null) {
  const city = String(zone || '').split('/').pop();
  if (ZONE_COUNTRY[city]) return ZONE_COUNTRY[city];
  const region = String(language || '').split(/[-_]/)[1];
  const iso = region && region.toUpperCase();
  return COUNTRIES.some((c) => c.iso === iso) ? iso : fallback;
}

// A number as dialled from anywhere: +<code><number without its leading 0>, or null when it can't be one.
// A number typed with + (or 00) already has its country.
function international(number, iso) {
  const text = String(number || '').trim();
  const digits = text.replace(/\D/g, '');
  if (/^\s*(\+|00)/.test(text)) {
    const own = text.startsWith('+') ? digits : digits.slice(2);
    return own.length >= 7 && own.length <= 15 ? `+${own}` : null;
  }
  const country = COUNTRIES.find((c) => c.iso === iso);
  if (!country) return null;
  const local = digits.replace(/^0+/, '');
  return local.length >= 4 && country.code.length + local.length <= 15 ? `+${country.code}${local}` : null;
}

// The flag of a country, from its ISO code
function flag(iso) {
  return String.fromCodePoint(...[...iso].map((c) => 0x1F1E6 + c.charCodeAt(0) - 65));
}

module.exports = {COUNTRIES, guess, international, flag};
