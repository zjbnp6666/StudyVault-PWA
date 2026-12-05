(function () {
  "use strict";

  window.STUDYVAULT_MOCK = {
    meta: {
      dateLabel: "12-02 周三",
      noteCount: 218,
      syncTime: "22:40",
      defaultNoteId: "webrtc-packet-loss",
      focusToday: "3h 20m",
      focusWeek: "28h"
    },

    noteCategories: ["全部", "C++", "Qt", "音视频", "Linux", "算法"],

    dashboard: {
      today: [
        "AI 工作台 C 档落地",
        "服务端 4.3 收口",
        "GLM 审查 13 条",
        "双客户端 #11 跑通"
      ],
      tomorrow: [
        "rtccall.cpp 接线",
        "编译跑双客户端 #11",
        "服务端 #9 硬化"
      ],
      unsure: [
        "弹窗按钮双击守卫是否覆盖所有入口",
        "离线申请是否重新入队"
      ],
      aiSummary: [
        { value: 1, label: "待审" },
        { value: 1, label: "执行中" },
        { value: 3, label: "已合并" }
      ]
    },

    weekly: [
      { value: 6, label: "笔记" },
      { value: 12, label: "任务" },
      { value: 28, label: "小时" }
    ],

    recentUpdates: [
      { noteId: "ffmpeg-pts", title: "FFmpeg pts wrap 定位", meta: "音视频 · 10-20" },
      { noteId: "qaudio-sink", title: "QAudioSink 线程阻塞坑", meta: "Qt · 09-18" },
      { noteId: "epoll", title: "epoll 边缘触发", meta: "Linux · 09-12" },
      { noteId: "udp-congestion", title: "UDP 拥塞控制", meta: "C++ · 08-30" },
      { noteId: "webrtc-packet-loss", title: "WebRTC 丢包重传", meta: "音视频 · 08-21" }
    ],

    notes: [
      {
        id: "ffmpeg-pts",
        title: "FFmpeg pts wrap 定位",
        category: "音视频",
        date: "10-20",
        summary: "用解码时间戳与流时间基定位 pts wrap，避免直接比较原始数值。",
        content: "# 现象\n播放到约 26 小时后时间戳回绕，排序逻辑出现短暂倒序。\n\n# 结论\n先把 pts 换算到统一时间基，再在 33 位空间内做前后差比较。不要直接比较原始 int64。\n\n# 验证\n构造跨越 wrap 点的两帧，检查差值仍为小正数。"
      },
      {
        id: "qaudio-sink",
        title: "QAudioSink 线程阻塞坑",
        category: "Qt",
        date: "09-18",
        summary: "QAudioSink 的写入调用不要放在 GUI 线程里做长阻塞。",
        content: "# 问题\n音频回调里直接等待缓冲区，窗口拖动时出现明显卡顿。\n\n# 处理\n把解码和写音频放到独立线程，GUI 线程只做状态同步。\n\n# 注意\nQt 对象跨线程使用前先确认线程归属和连接类型。"
      },
      {
        id: "epoll",
        title: "epoll 边缘触发",
        category: "Linux",
        date: "09-12",
        summary: "ET 模式必须一次读到 EAGAIN，否则同一批数据不会再触发事件。",
        content: "# 规则\nfd 设为非阻塞；事件触发后循环 read/write，直到返回 EAGAIN。\n\n# 常见错误\n只读固定长度就返回，剩余数据留在内核缓冲区。\n\n# 判据\n压测时检查连接是否长期可读却不再收到事件。"
      },
      {
        id: "udp-congestion",
        title: "UDP 拥塞控制",
        category: "C++",
        date: "08-30",
        summary: "实时音视频不能只看丢包率，还要同时观察 RTT 与发送队列。",
        content: "# 输入信号\n丢包率、RTT、接收端 jitter、发送队列长度。\n\n# 策略\n先降发送码率，再调整 FEC；NACK 只处理可恢复窗口内的丢包。\n\n# 边界\n弱网突刺时避免频繁切换策略造成码率震荡。"
      },
      {
        id: "webrtc-packet-loss",
        title: "WebRTC 丢包重传",
        category: "音视频",
        date: "08-21",
        summary: "先确认丢包是否落在 NACK 窗口，再决定重传或 PLC。",
        content: "# 原理\nNACK / FEC / PLC 三条路。\n\n# 实测\n丢包 5% 时 NACK 恢复率 [待填]。\n\n# 结论\n先上 NACK，再压编码码率；超出重传窗口的包直接交给 PLC。\n\n# 下一步\n补一组 2% / 5% / 10% 丢包对照数据。"
      },
      {
        id: "cpp-raii",
        title: "C++ 移动语义与 RAII",
        category: "C++",
        date: "08-14",
        summary: "资源所有权用类型表达，移动后对象只保留可析构状态。",
        content: "# 关键点\n析构负责释放，移动构造转移所有权，移动后源对象仍必须可析构。\n\n# 自检\n移动赋值是否先释放旧资源？自移动是否安全？\n\n# 结论\n优先用标准容器和智能指针表达所有权，不手写裸资源管理。"
      },
      {
        id: "queued-connection",
        title: "Qt 信号槽 QueuedConnection",
        category: "Qt",
        date: "08-02",
        summary: "跨线程默认队列连接，参数必须可复制并进入目标线程事件循环。",
        content: "# 机制\nQueuedConnection 把调用包装成事件，投递到接收者所属线程。\n\n# 注意\n自定义参数先注册元类型；接收线程事件循环阻塞时消息会堆积。\n\n# 验证\n打印发送线程与槽函数线程 ID。"
      },
      {
        id: "tcp-frame",
        title: "TCP 粘包与帧头设计",
        category: "C++",
        date: "07-26",
        summary: "定长帧头 + 长度字段，解析时先等完整帧再做业务分发。",
        content: "# 帧格式\nmagic + version + payloadLength + payload。\n\n# 解析\n缓冲区累积后循环取帧；长度字段设置上限，防止异常分配。\n\n# 错误处理\nmagic 不匹配时关闭连接，不做猜测式重新同步。"
      },
      {
        id: "ffmpeg-timebase",
        title: "FFmpeg 时间基换算",
        category: "音视频",
        date: "07-19",
        summary: "不同流有不同 time_base，比较时间前先换算到统一尺度。",
        content: "# 换算\n目标值 = 原始值 × srcTimeBase / dstTimeBase。\n\n# 注意\n中间计算使用 64 位整数，提前处理除零和溢出。\n\n# 场景\n音视频同步、seek、播放进度展示都要统一时间基。"
      },
      {
        id: "sliding-window",
        title: "滑动窗口限流",
        category: "算法",
        date: "07-10",
        summary: "把请求时间戳放进窗口队列，以队列长度判断当前速率。",
        content: "# 思路\n窗口内只保留最近 N 秒的时间戳，超过阈值拒绝新请求。\n\n# 复杂度\n单次检查均摊 O(k)，k 为窗口内请求数。\n\n# 边界\n需要单调时钟；并发场景下给队列加锁或改用原子计数。"
      }
    ],

    tasks: [
      {
        id: "T0003",
        status: "pending",
        statusLabel: "待审",
        agent: "codex",
        title: "登录页记住密码",
        repo: "/d/QTT/RTCCall",
        time: "22:31",
        detail: "patch 已存档"
      },
      {
        id: "T0004",
        status: "running",
        statusLabel: "执行中",
        agent: "glm",
        title: "给 FriendRequestDialog 补守卫",
        repo: "/d/QTT/RTCCall",
        time: "22:28",
        detail: ""
      },
      {
        id: "T0002",
        status: "merged",
        statusLabel: "已合并",
        agent: "note",
        title: "UV 分阶段笔记",
        repo: "学习仓",
        time: "21:05",
        detail: ""
      },
      {
        id: "T0001",
        status: "merged",
        statusLabel: "已合并",
        agent: "codex",
        title: "申请记录卡片 UI",
        repo: "/d/QTT/RTCCall",
        time: "20:12",
        detail: ""
      },
      {
        id: "T0005",
        status: "failed",
        statusLabel: "失败",
        agent: "glm",
        title: "批量重命名",
        repo: "学习仓",
        time: "19:40",
        detail: "等待重试"
      }
    ],

    logs: {
      today: "- 工作台看板接入\n- 双客户端 #11 跑通",
      tomorrow: "- rtccall.cpp 接线\n- 服务端 #9 硬化",
      unsure: "- 离线申请是否重新入队"
    },

    profile: {
      name: "宝哥",
      role: "C++ / Qt 客户端 · 音视频方向",
      github: "已连接 · StudyVault / StudyVault",
      stats: [
        { value: 218, label: "笔记" },
        { value: 5, label: "任务" },
        { value: 28, label: "小时" },
        { value: 13, label: "审查" }
      ]
    },

    skills: [
      { name: "C++ / RAII", level: 72 },
      { name: "Qt 客户端", level: 64 },
      { name: "音视频 / FFmpeg", level: 55 },
      { name: "Linux 网络", level: 42 },
      { name: "算法", level: 30 }
    ],

    tokenUsage: {
      dateLabel: "今日",
      note: "接入 token_usage.json 后自动刷新",
      models: [
        { key: "glm", label: "GLM", tokens: 148500, display: "148.5K", weight: 2 },
        { key: "codex", label: "Codex", tokens: 9700000, display: "9.7M", weight: 9 },
        { key: "claude", label: "Claude", tokens: 140000000, display: "140.0M", weight: 89, flag: "含缓存" }
      ]
    }
  };
})();
