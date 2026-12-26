return {
  -- it would install codelldb at the same time as mason.nvim, which fails
  { "jay-babu/mason-nvim-dap.nvim", opts = { automatic_installation = false } },
  {
    "mason-org/mason.nvim",
    opts = function(_, opts)
      table.insert(opts.ensure_installed, "debugpy")
      -- two extras list codelldb, and installing it twice fails too
      opts.ensure_installed = LazyVim.dedup(opts.ensure_installed)
    end,
  },
}
