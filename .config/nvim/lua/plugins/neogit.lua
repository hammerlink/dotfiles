return {
  {
    "NeogitOrg/neogit",
    dependencies = {
      "nvim-lua/plenary.nvim",
      "sindrets/diffview.nvim",
    },
    cmd = "Neogit",
    config = function()
      -- keeps which-key off <C-c>: on Neovim 0.13 it cancels <C-c><C-c>
      vim.api.nvim_create_autocmd("FileType", {
        pattern = { "gitcommit", "gitrebase" },
        callback = function(ev)
          vim.keymap.set("n", "<C-c>", "<C-c>", { buffer = ev.buf })
        end,
      })

      require("neogit").setup({
        commit_order = "",
        integrations = {
          diffview = true,
        },
        mappings = {
          popup = {
            ["g?"] = "HelpPopup",
            ["?"] = false,
          },
        },
      })
    end,
  },
}
