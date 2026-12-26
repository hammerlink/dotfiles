return {
  "mfussenegger/nvim-dap",
  opts = function()
    local dap = require("dap")
    for _, lang in ipairs({ "typescript", "javascript" }) do
      dap.configurations[lang] = dap.configurations[lang] or {}
      table.insert(dap.configurations[lang], {
        type = "pwa-node",
        request = "launch",
        name = "Deno: launch current file",
        runtimeExecutable = "deno",
        runtimeArgs = { "run", "--inspect-wait", "--allow-all" },
        program = "${file}",
        cwd = "${workspaceFolder}",
        attachSimplePort = 9229,
      })
    end
  end,
}
