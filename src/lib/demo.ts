import type { YTVideo } from "./youtube";
import type { TTVideo } from "./tiktok";

/** 仅在"浏览器预览且无法跨域抓取"时的演示数据；APK 里不会使用 */
const y = (id: string, title: string, channel: string, dur: string, views: string, published: string): YTVideo => ({ id, title, channel, dur, views, published, handle: "@demo" });

export const DEMO_YT: YTVideo[] = [
  y("dQw4w9WgXcQ", "Rick Astley - Never Gonna Give You Up (Official Video)", "Rick Astley", "3:33", "17亿次观看", "15年前"),
  y("9bZkp7q19f0", "PSY - GANGNAM STYLE(강남스타일) M/V", "officialpsy", "4:13", "55亿次观看", "13年前"),
  y("kJQP7kiw5Fk", "Luis Fonsi - Despacito ft. Daddy Yankee", "Luis Fonsi", "4:42", "86亿次观看", "8年前"),
  y("fJ9rUzIMcZQ", "Queen – Bohemian Rhapsody (Official Video Remastered)", "Queen Official", "5:59", "16亿次观看", "15年前"),
  y("JGwWNGJdvx8", "Ed Sheeran - Shape of You (Official Music Video)", "Ed Sheeran", "4:24", "63亿次观看", "8年前"),
  y("RgKAFK5djSk", "Wiz Khalifa - See You Again ft. Charlie Puth", "Wiz Khalifa", "3:58", "60亿次观看", "10年前"),
  y("OPf0YbXqDm0", "Mark Ronson - Uptown Funk (Official Video) ft. Bruno Mars", "Mark Ronson", "4:31", "50亿次观看", "10年前"),
  y("hT_nvWreIhg", "OneRepublic - Counting Stars", "OneRepublic", "4:17", "50亿次观看", "11年前"),
  y("jNQXAC9IJVE", "Me at the zoo", "jawed", "0:19", "3.2亿次观看", "20年前"),
  y("YQHsXMglC9A", "Adele - Hello (Official Music Video)", "Adele", "6:07", "35亿次观看", "10年前"),
];

const mp = (n: string) => `https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/${n}.mp4`;
const t = (i: number, n: string, author: string, desc: string, plays: number): TTVideo => ({ id: "demo" + i, author, nick: author, desc, play: mp(n), plays, likes: Math.floor(plays / 9), comments: Math.floor(plays / 200), shares: Math.floor(plays / 400), music: "original sound", w: 1280, h: 720 });

export const DEMO_TT: TTVideo[] = [
  t(1, "ForBiggerBlazes", "demo.creator", "演示视频：浏览器预览时无法跨域抓取，打包成 APK 后会显示真实内容 #demo", 1280000),
  t(2, "ForBiggerEscapes", "demo.travel", "演示视频 #旅行 #风景", 560000),
  t(3, "ForBiggerFun", "demo.fun", "演示视频 #搞笑", 2300000),
  t(4, "ForBiggerJoyrides", "demo.car", "演示视频 #汽车", 980000),
  t(5, "ForBiggerMeltdowns", "demo.food", "演示视频 #美食", 330000),
];
