Component({
    properties: {
        label: {
            type: String,
            value: '返回首页',
        },
    },
    methods: {
        onBack() {
            // tabBar 页面用 switchTab 回首页，navigateBack 对 tabBar 栈无效
            wx.switchTab({
                url: '/pages/index/index',
                fail: () => {
                    // 极端情况下退回上一页
                    wx.navigateBack({ delta: 1 });
                },
            });
        },
    },
});
