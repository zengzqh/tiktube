export interface Cat {
  id: string;
  zh: string;
  emoji: string;
  /** YouTube 搜索关键词 */
  yt: string[];
  /** TikTok 电脑网页版内嵌页的优质创作者账号 */
  tt: string[];
}

export const CATS: Cat[] = [
  { id: "funny", zh: "搞笑", emoji: "😂", yt: ["funny moments", "funny fails compilation"], tt: ["khaby.lame", "zachking", "brentrivera", "mrbeast"] },
  { id: "music", zh: "音乐", emoji: "🎵", yt: ["official music video", "live concert performance"], tt: ["taylorswift", "billieeilish", "jasonderulo", "spotify"] },
  { id: "dance", zh: "舞蹈", emoji: "💃", yt: ["dance performance", "dance cover"], tt: ["charlidamelio", "addisonre", "bellapoarch", "justmaiko"] },
  { id: "pets", zh: "萌宠", emoji: "🐱", yt: ["cute pets compilation", "funny cats and dogs"], tt: ["scout2015", "thedodo", "nala_cat", "tuckerbudzyn", "cutestanimals"] },
  { id: "food", zh: "美食", emoji: "🍜", yt: ["easy recipes cooking", "street food"], tt: ["gordonramsayofficial", "keith_lee125", "nick.digiovanni", "tasty"] },
  { id: "sports", zh: "体育", emoji: "⚽", yt: ["sports highlights", "best goals"], tt: ["espn", "nba", "nfl", "fcbarcelona", "realmadrid"] },
  { id: "tech", zh: "科技", emoji: "💻", yt: ["tech review", "new gadgets"], tt: ["mkbhd", "theverge"] },
  { id: "game", zh: "游戏", emoji: "🎮", yt: ["gaming highlights", "game trailer"], tt: ["ninja", "minecraft", "playstation", "xbox"] },
  { id: "anime", zh: "动漫", emoji: "🌸", yt: ["anime opening", "anime best moments"], tt: ["crunchyroll", "anime"] },
  { id: "travel", zh: "旅行", emoji: "✈️", yt: ["travel vlog", "world 4k walk"], tt: ["natgeo", "lonelyplanet"] },
  { id: "science", zh: "科学", emoji: "🔬", yt: ["science explained", "space documentary"], tt: ["nasa", "sciencechannel", "natgeo"] },
  { id: "beauty", zh: "美妆", emoji: "💄", yt: ["makeup tutorial", "skincare routine"], tt: ["hudabeauty", "sephora", "maybelline", "nikkietutorial"] },
  { id: "diy", zh: "手工", emoji: "🛠️", yt: ["diy crafts ideas", "life hacks"], tt: ["5.minute.crafts"] },
  { id: "car", zh: "汽车", emoji: "🚗", yt: ["car review", "supercar"], tt: ["lamborghini", "mercedesbenz", "ford", "porsche"] },
  { id: "news", zh: "资讯", emoji: "📰", yt: ["world news today", "news explained"], tt: ["washingtonpost", "nytimes", "bbcnews", "cnn"] },
  { id: "fitness", zh: "健身", emoji: "💪", yt: ["home workout", "yoga routine"], tt: ["jeffnippard"] },
  { id: "movie", zh: "影视", emoji: "🎬", yt: ["movie trailer", "tv series recap"], tt: ["netflix", "marvel", "disney", "hbomax"] },
  { id: "edu", zh: "学习", emoji: "📚", yt: ["learn something new", "ted talk"], tt: ["khanacademy", "bbcnews", "nasa"] },
];

export const catById = (id: string) => CATS.find((c) => c.id === id);

export const REGIONS: { code: string; zh: string }[] = [
  { code: "US", zh: "美国" },
  { code: "HK", zh: "香港" },
  { code: "TW", zh: "台湾" },
  { code: "JP", zh: "日本" },
  { code: "KR", zh: "韩国" },
  { code: "SG", zh: "新加坡" },
  { code: "GB", zh: "英国" },
];
