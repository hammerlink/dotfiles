vim.filetype.add({
  extension = { inc = "asm" },
})
return {
  { "nvim-treesitter/nvim-treesitter", opts = { ensure_installed = { "asm" } } },
  {
    "neovim/nvim-lspconfig",
    opts = {
      servers = {
        asm_lsp = {
          handlers = {
            ["textDocument/publishDiagnostics"] = function() end,
            ["textDocument/diagnostic"] = function() end,
          },
        },
      },
    },
  },
}
