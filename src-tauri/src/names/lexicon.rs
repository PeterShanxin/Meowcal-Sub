//! Word lists and fixed character sets the name rules consult.
//!
//! The lists are compiled into the binary so detection needs no file access:
//! `zh-common` and `zh-place` come from the jieba dictionary (MIT) and
//! `en-common` from SCOWL size 35 (see `LICENSE-NOTICE.md`).

use std::collections::HashSet;
use std::sync::OnceLock;

const ZH_COMMON_LIST: &str = include_str!("../../data/names/zh-common.txt");
const ZH_PLACE_LIST: &str = include_str!("../../data/names/zh-place.txt");
const EN_COMMON_LIST: &str = include_str!("../../data/names/en-common.txt");

pub(super) struct Lexicon {
    zh_common: HashSet<&'static str>,
    zh_place: HashSet<&'static str>,
    en_common: HashSet<&'static str>,
}

pub(super) fn lexicon() -> &'static Lexicon {
    static LEXICON: OnceLock<Lexicon> = OnceLock::new();
    LEXICON.get_or_init(|| Lexicon {
        zh_common: ZH_COMMON_LIST.split_whitespace().collect(),
        zh_place: ZH_PLACE_LIST.split_whitespace().collect(),
        en_common: EN_COMMON_LIST.split_whitespace().collect(),
    })
}

impl Lexicon {
    /// A common Chinese word from the dictionary.
    pub(super) fn zh_dict(&self, s: &str) -> bool {
        self.zh_common.contains(s)
    }

    /// A common word or a short phrase that subtitles use constantly.
    pub(super) fn zh_common(&self, s: &str) -> bool {
        self.zh_common.contains(s) || STOPW.contains(&s)
    }

    pub(super) fn zh_place(&self, s: &str) -> bool {
        self.zh_place.contains(s)
    }

    pub(super) fn en_common(&self, s: &str) -> bool {
        self.en_common.contains(s)
    }
}

pub(super) const SUR: &str = "林陈周白顾王李张刘赵黄吴徐孙胡朱高何郭马罗梁宋郑谢韩唐冯董萧程曹袁邓许傅沈曾彭吕苏卢蒋蔡贾丁魏薛叶阎余潘杜戴夏钟汪田任姜范方石姚谭廖邹熊金陆郝孔崔康毛邱秦江史侯邵孟龙万段钱汤尹黎易常武乔贺赖龚文";
pub(super) const STOPC: &str = "的了是不在这那你我他她它们吗呢吧啊么就都也还又要会能说去来个一有没到看想知道好过得着把被给和与跟见回家什怎很太上下里从对";
/// `STOPC` less the characters a place name may hold after a place cue (离开上越市).
pub(super) const STOPC_CUED: &str = "的了是不这那你我他她它们吗呢吧啊么就都也还又要会能说个一有没想知道好过得着把被给和与跟家什怎很太";
pub(super) const NICK_PREFIX: &str = "老小阿";
pub(super) const ZH_HIGH: &[&str] = &[
    "老师",
    "老板",
    "小姐",
    "小时",
    "阿姨",
    "老婆",
    "老公",
    "小孩",
    "老家",
    "老人",
    "小心",
    "小说",
    "小钱",
    "小王子",
    "老天",
    "老爷",
];
pub(super) const STOPW: &[&str] = &[
    "知道",
    "今天",
    "明天",
    "晚上",
    "回来",
    "回去",
    "什么",
    "怎么",
    "没事",
    "好的",
    "记得",
    "算了",
    "谢谢",
    "为什么",
    "时候",
    "一起",
    "以前",
    "下次",
    "马上",
    "门口",
    "东西",
    "消息",
    "不过",
    "其实",
    "然后",
    "对了",
    "好吧",
    "快点",
    "等等",
    "不是",
];
pub(super) const TITLE_ZH: &[&str] = &[
    "先生", "小姐", "老师", "师兄", "师姐", "师妹", "师弟", "师父", "公公", "掌柜", "总", "哥",
    "姐", "叔", "姨", "大人", "老板", "队长", "医生", "警官",
];
pub(super) const CUE_AFTER: &str = "说笑哭问喊叫在也还没把从去跟和是就又已都会能要";
pub(super) const PLACE_SUF: &[&str] = &[
    "城", "镇", "村", "市", "县", "山", "港", "岛", "湖", "河", "谷", "关", "峰", "基地", "庄",
    "寨", "府",
];
pub(super) const PLACE_PRE: &[&str] = &["去", "到", "在", "从", "离开", "来自", "往", "回"];
pub(super) const ORG_SUF: &[&str] = &["号", "派", "门", "帮", "宗", "公司", "集团", "剑", "刀"];

pub(super) fn has(set: &str, c: char) -> bool {
    set.contains(c)
}

pub(super) fn is_cjk(c: char) -> bool {
    ('\u{4e00}'..='\u{9fff}').contains(&c)
}

pub(super) fn all_cjk(s: &[char]) -> bool {
    !s.is_empty() && s.iter().all(|c| is_cjk(*c))
}
