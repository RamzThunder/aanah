// Official video links checked on 2026-11-24. Embedding and intro offsets
// require a classroom preflight; availability is controlled by YouTube.
import {OFFICIAL_INTRO_AUDIO} from './intro-audio.mjs';
import {SHORTFORM_ADDITIONS} from './shortform-bank.mjs';
import {BANK_EDITS} from './bank-edits.mjs';
import {applyBankEdit, migrateSavedSong} from './core.mjs';

const HIP_HOP = '힙합';
const FILM = '영화 수록곡';
const ANIMATION = '어린이 애니 OST';

// IDs match earlier exports and must not be reused.
export const RETIRED_SONG_IDS = new Set(
  [20, ...Array.from({length: 28}, (_, i) => 71 + i)].map(number => `song-${number}`)
);

const rows = [
  [1,2024,'Supernova','aespa','phuiiNCxRMg','SkP_MvTKTJM'],
  [2,2024,'Magnetic','ILLIT','Vk5-c_v4gMU'],
  [3,2024,'첫 만남은 계획대로 되지 않아','TWS','hVAc1Vf2ITU'],
  [4,2024,'나는 아픈 건 딱 질색이니까','(여자)아이들','ATK7gAaZTOM'],
  [5,2024,'해야 (HEYA)','IVE','07EzMbVH3QE'],
  [6,2024,'HAPPY','DAY6','2o1zdX72400'],
  [7,2024,'Whiplash','aespa','jWQx2f-CErU'],
  [8,2024,'Armageddon','aespa','nFYwcndNuOY'],
  [9,2024,'APT.','ROSÉ & Bruno Mars','ekr2nIex040','tQRt_P_-EHg'],
  [10,2024,'CRAZY','LE SSERAFIM','n6B5gQXlB-0'],
  [11,2025,'REBEL HEART','IVE','g36q0ZLvygQ'],
  [12,2025,'ATTITUDE','IVE','38xYeot-ciM'],
  [13,2025,'뛰어 (JUMP)','BLACKPINK','CgCVZdcKcqY'],
  [14,2025,'like JENNIE','JENNIE','aS7al94FVbk'],
  [15,2025,'Dirty Work','aespa','M2WTUoy4y6E'],
  [16,2025,'TOO BAD','G-DRAGON feat. Anderson .Paak','o9DhvbqYzns'],
  [17,2025,'Rich Man','aespa','5oQVTnq-UKk'],
  [18,2025,'XOXZ','IVE','B1ShLiq3EVc'],
  [19,2025,'HOT','LE SSERAFIM','r9AEGPB6qIU'],
  [21,2026,'BANG BANG','IVE','9qkpcLK422o'],
  [22,2026,'SWIM','BTS','b4iVv91Z6lY'],
  [23,2026,'LEMONADE','aespa','83C3TZ4Zm_o','LBhcqYqeu0U'],
  [24,2026,'404 (New Era)','KiiiKiii','zhHB4dZTChw'],
  [25,2026,'RUDE!','Hearts2Hearts','F7sGJVUrkjQ','Q4AE3ub4nBM'],
  [26,2026,'춤 (CHOOM)','BABYMONSTER','x3eqqoZPV_E'],
  [27,2026,'Heavy Serenade','NMIXX','6Ycn9qZK09I'],
  [28,2026,'캐치 캐치 (Catch Catch)','YENA','NOiyDlWl534'],
  [29,2026,"It’s Me",'ILLIT','bMhDJ0S0OBA'],
  [30,2026,'2.0','BTS','_gyultVTesk'],
  [31,2020,'Dynamite','BTS','gdZLi9oWNZg'],
  [32,2020,'How You Like That','BLACKPINK','ioNng23DkIM'],
  [33,2020,'I CAN’T STOP ME','TWICE','CM4CkVFmTds'],
  [34,2020,'Black Mamba','aespa','ZeerrnuLi5E'],
  [35,2020,'살짝 설렜어 (Nonstop)','OH MY GIRL','iDjQSdN_ig8'],
  [36,2020,'아무노래','지코 (ZICO)','UuV2BmJ1p_I',null,HIP_HOP],
  [37,2020,'Not Shy','ITZY','wTowEKjDGkU'],
  [38,2020,'God’s Menu (神메뉴)','Stray Kids','TQTlCHxyuu8'],
  [39,2020,'Left & Right','SEVENTEEN','HdZdxocqzq4'],
  [40,2020,'La Di Da','EVERGLOW','jeI992mvlEY'],
  [41,2021,'Butter','BTS','WMweEpGlu_U'],
  [42,2021,'Next Level','aespa','4TWR90KJl84'],
  [43,2021,'ELEVEN','IVE','--FmExEAsM8'],
  [44,2021,'Alcohol-Free','TWICE','XA2YEHn-A8Q'],
  [45,2021,'LOCO','ITZY','MjCZfZfucEc'],
  [46,2021,'Celebrity','아이유 (IU)','0-q1KafFCLU'],
  [47,2021,'On The Ground','ROSÉ','CKZvWhCqx1s'],
  [48,2021,'소리꾼','Stray Kids','EaswWiwMVs8'],
  [49,2021,'Ready to love','SEVENTEEN','yCvSR4lSqTg'],
  [50,2021,'0X1=LOVESONG (I Know I Love You)','투모로우바이투게더 feat. Seori','d5bbqKYu51w'],
  [51,2022,'LOVE DIVE','IVE','Y8JFxS1HlDo'],
  [52,2022,'Hype Boy','NewJeans','11cta61wi0g'],
  [53,2022,'Ditto','NewJeans','pSUydWEqKwE','-g9I2neQR7w'],
  [54,2022,'TOMBOY','(여자)아이들','Jh4QFaPmdss'],
  [55,2022,'ANTIFRAGILE','LE SSERAFIM','pyf8cbqyfPs'],
  [56,2022,'Feel My Rhythm','Red Velvet','R9At2ICm4LQ'],
  [57,2022,'Pink Venom','BLACKPINK','gQlMMD8auMs'],
  [58,2022,'POP!','NAYEON','f6YDKF0LVWw'],
  [59,2022,'MANIAC','Stray Kids','OvioeS1ZZ7o'],
  [60,2022,'HOT','SEVENTEEN','gRnuFC4Ualw'],
  [61,2023,'I AM','IVE','6ZUIwj3FgUY'],
  [62,2023,'Super Shy','NewJeans','ArmDp-zijuc'],
  [63,2023,'퀸카 (Queencard)','(여자)아이들','7HDeem-JaSY'],
  [64,2023,'UNFORGIVEN','LE SSERAFIM feat. Nile Rodgers','UBURTj20HXI'],
  [65,2023,'Spicy','aespa','Os_heh8vPfs'],
  [66,2023,'Seven','정국 (Jung Kook) feat. Latto','QU9c0053UAU'],
  [67,2023,'꽃 (FLOWER)','JISOO','YudHcBIxlYw'],
  [68,2023,'손오공 (Super)','SEVENTEEN','-GQg25oP0S4'],
  [69,2023,'특 (S-Class)','Stray Kids','JsOOis4bBFg'],
  [70,2023,'Get A Guitar','RIIZE','iUw3LPM7OBU'],
  [99,2025,'Golden','HUNTR/X','yebNIHKAC4A','9_bTl2vvYQg',FILM,'케이팝 데몬 헌터스'],
  [100,2020,'Higher','툴라 (TULA)','uLy88J5BbEg',null,ANIMATION,'신비아파트 고스트볼 더블X: 수상한 의뢰'],
  [101,2021,'운명의 시간','윤도현','NujcjDM-cAk',null,ANIMATION,'신비아파트 고스트볼Z: 어둠의 퇴마사'],
  [102,2022,'알쏭달쏭 캐치! 티니핑 오프닝','이정은','vFS_9yQppX8',null,ANIMATION,'알쏭달쏭 캐치! 티니핑'],
  [103,2023,'We Go','aespa','JB8pXJiys-g','P0JBkd3mJ74',ANIMATION,'포켓몬스터: 리코와 로드의 모험'],
  [104,2024,'슈팅스타 캐치! 티니핑 주제곡','이정은','8t7UQwX8Cr4',null,ANIMATION,'슈팅스타 캐치! 티니핑'],
  [105,2025,'프린세스 캐치! 티니핑 주제곡','리즈 (IVE)','RNAkSI0-zMI',null,ANIMATION,'프린세스 캐치! 티니핑'],
  [106,2026,'파편의 궤도','안태규 (Dragon Pony)','hM0ijNSvo00',null,ANIMATION,'포켓몬스터: 라이징 어게인'],
  [107,2021,'회전목마','sokodomo feat. Zion.T, 원슈타인','tnAxZipkuWw','3laLavGghc0',HIP_HOP],
  [108,2022,'새삥','지코 (ZICO) feat. 호미들','JnQu_5O4lh4','C_cpDd0WYTk',HIP_HOP],

  // 2020 chart additions
  [109, 2020, "Lovesick Girls", "BLACKPINK", "dyRsYk0LyA8"],
  [110, 2020, "덤더럼 (Dumhdurum)", "Apink", "WqzTRK5GPWQ"],
  [111, 2020, "ON", "BTS", "mPVDGOVjRQ0"],
  [112, 2020, "Life Goes On", "BTS", "-5q5mZbe3V8"],
  [113, 2020, "에잇 (eight)", "아이유 (IU) feat. SUGA", "TgOu00Mf3kI"],
  [114, 2020, "Dolphin", "OH MY GIRL", "oaRTMjLdiDw"],
  [115, 2020, "WANNABE", "ITZY", "fE2h3lGlOsk"],
  [116, 2020, "MORE & MORE", "TWICE", "mH0_XpSHkZo"],
  [117, 2020, "다시 여기 바닷가", "싹쓰리 (SSAK3)", "ESKfHHtiSjs"],
  [118, 2020, "DON’T TOUCH ME", "환불원정대", "PXE2Ykf8fXQ"],
  // 2021 chart additions
  [119, 2021, "라일락", "아이유 (IU)", "v7bnOxV4jAc"],
  [120, 2021, "신호등", "이무진", "SK6Sm2Ki9tI"],
  [121, 2021, "Permission to Dance", "BTS", "CuklIb9d3fI"],
  [122, 2021, "Savage", "aespa", "WPdWvnAAurg"],
  [123, 2021, "Dun Dun Dance", "OH MY GIRL", "HzOjwL7IP_o"],
  [124, 2021, "ASAP", "STAYC", "NsY-9MCOIAQ"],
  [125, 2021, "색안경 (STEREOTYPE)", "STAYC", "Xmxcnf2v_gs"],
  [126, 2021, "치맛바람 (Chi Mat Ba Ram)", "브레이브걸스", "e70PkoJhQYM"],
  [127, 2021, "Weekend", "태연 (TAEYEON)", "RmuL-BPFi2Q"],
  [128, 2021, "DUMB DUMB", "전소미", "tg2uF3R_Ozo"],
  // 2022 chart additions
  [129, 2022, "After LIKE", "IVE", "F0B7HDiY-10"],
  [130, 2022, "Attention", "NewJeans", "js1CtxSY38I"],
  [131, 2022, "Girls", "aespa", "dYRITmpFbJ4"],
  [132, 2022, "FEARLESS", "LE SSERAFIM", "4vbDFu0PUew"],
  [133, 2022, "That That", "싸이 (PSY) feat. SUGA", "8dJyRm2jJ-U"],
  [134, 2022, "봄여름가을겨울 (Still Life)", "BIGBANG", "eN5mG_yMDiM"],
  [135, 2022, "Talk that Talk", "TWICE", "k6jqx9kZgPM"],
  [136, 2022, "RUN2U", "STAYC", "grG41kS4MUA"],
  [137, 2022, "WHEN I MOVE", "KARA", "XwcK-twSXB4"],
  [138, 2022, "Shut Down", "BLACKPINK", "POe9SOEKotk"],
  // 2023 chart additions
  [139, 2023, "Kitsch", "IVE", "pG6iaOMV46I"],
  [140, 2023, "OMG", "NewJeans", "_ZAgIHmHLdc"],
  [141, 2023, "ETA", "NewJeans", "jOTfBlKSQYY"],
  [142, 2023, "Teddy Bear", "STAYC", "SxHmoifp0oQ"],
  [143, 2023, "Perfect Night", "LE SSERAFIM", "hLvWy2b857I"],
  [144, 2023, "Drama", "aespa", "D8VEhcPeSlc"],
  [145, 2023, "Baddie", "IVE", "Da4P2uT4mVc"],
  [146, 2023, "Love Lee", "AKMU", "EIz09kLzN9k"],
  [147, 2023, "후라이의 꿈", "AKMU", "3kGAlp_PNUg"],
  [148, 2023, "Standing Next to You", "정국 (Jung Kook)", "UNo0TG9LwwI"],
  // 2024 chart additions
  [149, 2024, "밤양갱", "비비 (BIBI)", "smdmEhkIRVc"],
  [150, 2024, "Love wins all", "아이유 (IU)", "JleoAppaxi0"],
  [151, 2024, "SPOT!", "지코 (ZICO) feat. JENNIE", "xfqBQ2XhBCg", null, HIP_HOP],
  [152, 2024, "POWER", "G-DRAGON", "NMjhjrBIrG8", null, HIP_HOP],
  [153, 2024, "HOME SWEET HOME", "G-DRAGON feat. 태양, 대성", "kyYyXncI3jw"],
  [154, 2024, "Love 119", "RIIZE", "0TAAUWHo4Ec"],
  [155, 2024, "내가 S면 넌 나의 N이 되어줘", "TWS", "NRgZuuwD2WY"],
  [156, 2024, "How Sweet", "NewJeans", "Q3K0TOvTOno"],
  [157, 2024, "Bubble Gum", "NewJeans", "ft70sAYrFyY"],
  [158, 2024, "Supersonic", "프로미스나인", "0LiQp7y8Wwc"],
  // 2025 chart additions
  [159, 2025, "오늘만 I LOVE YOU", "BOYNEXTDOOR", "B4mLKcVIERs"],
  [160, 2025, "Good Goodbye", "화사 (HWASA)", "Qe8fa4b5xNU"],
  [161, 2025, "FAMOUS", "ALLDAY PROJECT", "VjvzYjU1mY0", "Gih5JOFQ1YQ"],
  [162, 2025, "WICKED", "ALLDAY PROJECT", "mhKCRnUKp5U"],
  [163, 2025, "The Chase", "Hearts2Hearts", "kxUA2wwYiME", "dTVCk33AQEs"],
  [164, 2025, "STYLE", "Hearts2Hearts", "n7kFRxFIPrI"],
  [165, 2025, "I DO ME", "KiiiKiii", "hAEfi_SKTEU", "rupiDaKgnFM"],
  [166, 2025, "빌려온 고양이 (Do the Dance)", "ILLIT", "negtrQu5mTA"],
  [167, 2025, "THUNDER", "SEVENTEEN", "pS57UX6s-xw"],
  [168, 2025, "HANDS UP", "MEOVV", "sL0pCS6K9bc"],
  // 2026 chart additions
  [169, 2026, "소문의 낙원", "AKMU", "RARPlifpYXM", "6Xa1VDLACPo"],
  [170, 2026, "기쁨, 슬픔, 아름다운 마음", "AKMU", "SNn_H_Q2moo"],
  [171, 2026, "REDRED", "CORTIS", "U6BDbXIah-Y"],
  [172, 2026, "BLACKHOLE", "IVE", "1Lmy7qwmSMc"],
  [173, 2026, "GO", "BLACKPINK", "2GJfWMYCWY0"],
  [174, 2026, "Lemon Tang", "Hearts2Hearts", "1VqxWNwgf5Q"],
  [175, 2026, "WDA (Whole Different Animal)", "aespa feat. G-DRAGON", "iTJSbJtS8MU"],
  [176, 2026, "하루에 하루만 더 (Stick With You)", "투모로우바이투게더", "jOnLqqDRfY4"],
  [177, 2026, "체포하겠어 (You’re Under Arrest)", "ILLIT", "V2V9-9VhYJo"],
  [178, 2026, "Looks Can Kill", "IVE", "rsNhWkC4neE"],
  // 아나 요청함 신청곡 (2026-11-24 반영). 기본 영상은 공식 뮤비·음원이며 전주 시작 지점은 미리듣기로 확인한다.
  [202, 2005, "질풍가도", "유정석", "BFguYNU4E8g", "", "응원가", "쾌걸 근육맨 2세"],
  [203, 2022, "사건의 지평선", "윤하", "BBdC1rl5sKY", "", "발라드"],
  [204, 2021, "사랑은 늘 도망가", "임영웅", "LKQ-18LoFQk", "", "OST", "신사와 아가씨"],
  [205, 2023, "에피소드", "이무진", "PVIf531Dt8E", "", "밴드·인디"],
  [206, 2024, "청춘만화", "이무진", "1bZNp9d7pLM", "", "밴드·인디"],
  [207, 2020, "밤하늘의 별을 (2020)", "경서", "NuTNPV72rFo", "", "발라드"],
  [208, 2022, "나의 X에게", "경서", "S1JB_T6Fths", "", "발라드"],
  [209, 2022, "다시 만날 수 있을까", "임영웅", "sHqFqWDviBg", "", "발라드"],
  [210, 2022, "호랑수월가", "탑현", "D92O5JT3E8A", "", "발라드"],
  [211, 2024, "소나기", "이클립스 (ECLIPSE)", "fBB4MaBybyg", "", "OST", "선재 업고 튀어"],
  [212, 2024, "Small girl", "이영지 feat. 도경수 (D.O.)", "11iZcYbq_is", "", "R&B"],
  [213, 2024, "Cosmic", "Red Velvet", "FyG21rXCxlY"],
  [214, 2022, "I Don’t Think That I Like Her", "Charlie Puth", "9voN0gkdlS4", "", "팝"],
  [215, 2022, "我姓石 (워씽시)", "顾夕 (GUXI)", "WYM_YJnUrjc", "", "밈·챌린지"],
  [216, 2015, "MEGALOVANIA", "Toby Fox", "0FCvzsVlXpQ", "", "게임 OST", "UNDERTALE"],
  [217, 2015, "Hey Mama", "David Guetta feat. Nicki Minaj, Bebe Rexha & Afrojack", "uO59tfQ2TbA", "", "팝"],
  [218, 2022, "可愛くてごめん (귀여워서 미안해)", "HoneyWorks feat. ちゅーたん (CV: 早見沙織)", "K4xLi8IF1FM", "", "J-pop"],
  [219, 2024, "마라탕후루", "서이브", "jtHqPohjG6w", "", "밈·챌린지"],
  [220, 2024, "KHÔNG SAO CẢ (괜찮아 딩딩딩)", "7dnight", "9rNPLYjBe20", "zUzyX34I7FM", "밈·챌린지"],
  [221, 2013, "첫 눈", "EXO", "h0b4nw7NDhA"],
  [222, 2026, "니가 좋아", "최성곤 (오정세)", "iTu8K6WeAKg", "", "영화 수록곡", "와일드 씽"],
  [223, 2020, "시작", "가호", "6LDg0YGYVw4", "", "OST", "이태원 클라쓰"],
  [224, 2022, "스티커 사진", "21학번", "85ryqI84DGA", "", "밴드·인디"],
  [225, 2026, "You Can’t Stop Me Now", "B.A.S.E", "r0r6rxhXwXU", "", "응원가"],
  [226, 2023, "晩餐歌 (만찬가)", "tuki.", "oZpYEEcvu5I", "", "J-pop"],
  [227, 2023, "Smoke (Prod. Dynamicduo, Padi)", "다이나믹 듀오, 이영지", "ZwXzaqzRVi4", "", "힙합"],
  [228, 2003, "さくらんぼ (사쿠란보)", "大塚愛 (오츠카 아이)", "upODO6OuOOk", "", "J-pop"],
  [229, 2026, "うさぎラップ (우사기 랩)", "うさぎ (CV: 小澤亜李)", "wFOjWCLPDDM", "", "어린이 애니 OST", "치이카와"],
  [230, 2012, "추격자 (The Chaser)", "인피니트", "wgmSImDoJNg"],
  [231, 2018, "Lemon", "米津玄師 (요네즈 켄시)", "SX_ViT4Ra7k", "", "J-pop"],
  [232, 1995, "残酷な天使のテーゼ (잔혹한 천사의 테제)", "高橋洋子 (다카하시 요코)", "o6wtDPVkKqI", "", "J-pop", "신세기 에반게리온"],
  [233, 2002, "빠이빠이야", "소명", "KYvKCuNMV8M", "", "트로트"],
  [234, 2006, "몽키매직", "이박사", "1GHp3GRt2BU", "", "트로트"],
  [235, 1980, "Eldorado", "Goombay Dance Band", "PCMA6KzQGZc", "", "팝"],
  [236, 2003, "달빛소년", "체리필터", "g4tJZSlIAYs", "", "밴드·인디"],
  [237, 2023, "森の小さなレストラン (숲속의 작은 레스토랑)", "手嶌葵 (테시마 아오이)", "EYGGd2NKwtI", "", "J-pop"],
  [238, 2020, "문어의 꿈", "안예은", "bSvvb3KyPH8", "", "밴드·인디"],
  [239, 2025, "愛♡スクリ～ム！ (아이 스크림)", "AiScReam", "8Yy7Jzle338", "", "J-pop", "러브라이브!"],
  [240, 1999, "검정고무신", "김국환", "CLkzE8Q5xXI", "", "어린이 애니 OST", "검정고무신"],
  [241, 2015, "높이 날아 (Fly High)", "김창선", "4ZDoI2mGB9E", "", "어린이 애니 OST", "터닝메카드"],
];
const defaultRows = rows.map(([number,year,title,artist,answerVideo,introVideo,genre = 'K-pop',work])=>({
  id:`song-${number}`,year,title,artist,genre,introVideo:introVideo||answerVideo,
  answerVideo,...(work ? {work} : {}),introStart:0,answerStart:0,checked:false
}));
const previousDefaults = new Map(defaultRows.map(song => [song.id, song]));

export const BANK = [...defaultRows.map(song => {
  const audio = OFFICIAL_INTRO_AUDIO.get(song.id);
  return audio ? {...song, introVideo: audio} : song;
}), ...SHORTFORM_ADDITIONS].map(song => applyBankEdit(song, BANK_EDITS[song.id]));

// Update older saved copies that still use the original defaults.
export function updateLegacySong(song) {
  const legacy = updateLegacyDefaults(song);
  const edit = BANK_EDITS[song.id];
  const current = BANK.find(current => current.id === song.id);
  // 다른 영상으로 직접 바꾼 곡에는 기본 음원의 시작 시간을 옮기지 않는다.
  if (edit?.introStart && current && legacy.introVideo !== current.introVideo &&
      !edit.introVideo?.from.includes(legacy.introVideo)) {
    const {introStart, ...otherFields} = edit;
    return migrateSavedSong(legacy, otherFields);
  }
  return migrateSavedSong(legacy, edit);
}
function updateLegacyDefaults(song) {
  if (song.id === 'song-36' && song.title === '아무노래' &&
      song.artist === '지코 (ZICO)' && song.genre === 'K-pop') {
    song = {...song, genre: HIP_HOP};
  }
  if (song.id === 'song-25' && song.title === 'RUDE!' &&
      song.artist === 'Hearts2Hearts' && song.introVideo === 'F7sGJVUrkjQ' &&
      song.introStart === 0 && !song.checked) {
    return {...song, introVideo: 'Q4AE3ub4nBM'};
  }
  const audio = OFFICIAL_INTRO_AUDIO.get(song.id);
  const original = previousDefaults.get(song.id);
  if (audio && original && song.title === original.title && song.artist === original.artist &&
      song.introVideo === original.introVideo && song.introStart === 0 && !song.checked) {
    return {...song, introVideo: audio};
  }
  return song;
}
