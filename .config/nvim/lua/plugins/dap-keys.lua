return {
  "mfussenegger/nvim-dap",
  keys = function(_, keys)
    local dap = function()
      return require("dap")
    end

    local function map(lhs, rhs, desc)
      table.insert(keys, { lhs, rhs, desc = "Debug: " .. desc })
    end

    map("<F5>", function()
      dap().terminate()
    end, "Terminate")
    map("<F6>", function()
      dap().run_to_cursor()
    end, "Run to cursor")
    map("<F7>", function()
      dap().step_into()
    end, "Step into")
    map("<F8>", function()
      dap().step_over()
    end, "Step over")
    map("<F9>", function()
      dap().continue()
    end, "Continue")
    map("<F12>", function()
      require("dap.ui.widgets").hover()
    end, "Value under cursor")

    -- Shift+F8: terminals send it either as <S-F8> or as <F20>
    for _, lhs in ipairs({ "<S-F8>", "<F20>" }) do
      map(lhs, function()
        dap().step_out()
      end, "Step out")
    end

    return keys
  end,
}
