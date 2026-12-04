using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

internal static class AnswerWorker
{
    // Windows x64 ABI for the llama.cpp b12359 runtime shipped with Nivo.
    [StructLayout(LayoutKind.Sequential)]
    private struct ModelParams
    {
        public IntPtr Devices, BufferOverrides;
        public int GpuLayers, SplitMode, LoadMode, LazyMode, MainGpu;
        public IntPtr TensorSplit, Progress, ProgressData, MetadataOverrides;
        public byte VocabOnly, CheckTensors, ExtraBuffers, NoHost, NoAllocation, LoadMtp;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct ContextParams
    {
        public uint Context, Batch, MicroBatch, Sequences, SequenceSnapshots, Outputs, OutputsPerSequence;
        public int Threads, BatchThreads, ContextType, RopeScaling, Pooling, Attention, FlashAttention;
        public float RopeBase, RopeScale, YarnExpansion, YarnAttention, YarnFast, YarnSlow;
        public uint YarnContext;
        public IntPtr Evaluate, EvaluateData;
        public int KeyType, ValueType;
        public UIntPtr ExpertCache;
        public float ExpertCpuShare;
        public IntPtr Abort, AbortData;
        public byte Embeddings, CacheOffload, NoPerformanceLog, OperatorOffload, FullSwa, UnifiedCache;
        public IntPtr Samplers;
        public UIntPtr SamplerCount;
        public IntPtr ParentContext;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Batch
    {
        public int Count;
        public IntPtr Tokens, Embeddings, Positions, SequenceCounts, SequenceIds, Logits;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct SamplerParams { public byte NoPerformanceLog; }

    private const string Library = "llama.dll";
    private const CallingConvention C = CallingConvention.Cdecl;
    private const int Q8 = 8;
    private const int FlashAttentionEnabled = 1;
    private const int BatchSize = 256;
    private const int AnswerTokens = 64;

    [DllImport("ggml.dll", CallingConvention = C)] private static extern void ggml_backend_load_all();
    [DllImport(Library, CallingConvention = C)] private static extern void llama_backend_init();
    [DllImport(Library, CallingConvention = C)] private static extern void llama_backend_free();
    [DllImport(Library, CallingConvention = C)] private static extern ModelParams llama_model_default_params();
    [DllImport(Library, CallingConvention = C)] private static extern ContextParams llama_context_default_params();
    [DllImport(Library, CallingConvention = C)] private static extern SamplerParams llama_sampler_chain_default_params();
    [DllImport(Library, CallingConvention = C)] private static extern IntPtr llama_model_load_from_file(byte[] file, ModelParams parameters);
    [DllImport(Library, CallingConvention = C)] private static extern void llama_model_free(IntPtr model);
    [DllImport(Library, CallingConvention = C)] private static extern IntPtr llama_init_from_model(IntPtr model, ContextParams parameters);
    [DllImport(Library, CallingConvention = C)] private static extern void llama_free(IntPtr context);
    [DllImport(Library, CallingConvention = C)] private static extern IntPtr llama_model_get_vocab(IntPtr model);
    [DllImport(Library, CallingConvention = C)] private static extern int llama_tokenize(IntPtr vocab, byte[] text, int length,
        [Out] int[] tokens, int maxTokens, [MarshalAs(UnmanagedType.I1)] bool addSpecial, [MarshalAs(UnmanagedType.I1)] bool parseSpecial);
    [DllImport(Library, CallingConvention = C)] private static extern int llama_decode(IntPtr context, Batch batch);
    [DllImport(Library, CallingConvention = C)] private static extern IntPtr llama_sampler_chain_init(SamplerParams parameters);
    [DllImport(Library, CallingConvention = C)] private static extern void llama_sampler_chain_add(IntPtr chain, IntPtr sampler);
    [DllImport(Library, CallingConvention = C)] private static extern IntPtr llama_sampler_init_top_k(int count);
    [DllImport(Library, CallingConvention = C)] private static extern IntPtr llama_sampler_init_top_p(float probability, UIntPtr minKeep);
    [DllImport(Library, CallingConvention = C)] private static extern IntPtr llama_sampler_init_min_p(float probability, UIntPtr minKeep);
    [DllImport(Library, CallingConvention = C)] private static extern IntPtr llama_sampler_init_temp(float temperature);
    [DllImport(Library, CallingConvention = C)] private static extern IntPtr llama_sampler_init_dist(uint seed);
    [DllImport(Library, CallingConvention = C)] private static extern int llama_sampler_sample(IntPtr sampler, IntPtr context, int index);
    [DllImport(Library, CallingConvention = C)] private static extern void llama_sampler_free(IntPtr sampler);
    [DllImport(Library, CallingConvention = C)] [return: MarshalAs(UnmanagedType.I1)]
    private static extern bool llama_vocab_is_eog(IntPtr vocab, int token);
    [DllImport(Library, CallingConvention = C)] private static extern int llama_token_to_piece(IntPtr vocab, int token,
        [Out] byte[] piece, int capacity, int trim, [MarshalAs(UnmanagedType.I1)] bool special);

    private static int Main(string[] args)
    {
        IntPtr model = IntPtr.Zero;
        bool initialized = false;
        try
        {
            if (args.Length != 2) return 2;
            int threads = Math.Max(1, Math.Min(6, Int32.Parse(args[0])));
            int batchThreads = Math.Max(1, Math.Min(8, Int32.Parse(args[1])));
            string root = AppDomain.CurrentDomain.BaseDirectory;
            Directory.SetCurrentDirectory(root);
            ggml_backend_load_all();
            llama_backend_init();
            initialized = true;
            ModelParams parameters = llama_model_default_params();
            parameters.GpuLayers = 0;
            model = llama_model_load_from_file(Encoding.UTF8.GetBytes(Path.Combine(root, "qwen3-0.6b-q3.gguf") + "\0"), parameters);
            if (model == IntPtr.Zero) return 3;
            Console.WriteLine("READY");
            Console.Out.Flush();
            string line = Console.ReadLine();
            if (String.IsNullOrEmpty(line) || line.Length > 16384) return 2;
            return Generate(model, Convert.FromBase64String(line), threads, batchThreads);
        }
        catch (Exception error)
        {
            Console.Error.WriteLine(error.GetType().Name);
            return 1;
        }
        finally
        {
            if (model != IntPtr.Zero) llama_model_free(model);
            if (initialized) llama_backend_free();
        }
    }

    private static unsafe int Generate(IntPtr model, byte[] prompt, int threads, int batchThreads)
    {
        IntPtr vocabulary = llama_model_get_vocab(model);
        int[] tokens = new int[1024];
        int count = llama_tokenize(vocabulary, prompt, prompt.Length, tokens, tokens.Length, true, true);
        if (count <= 0 || count > tokens.Length - AnswerTokens) return 4;

        ContextParams parameters = llama_context_default_params();
        parameters.Context = (uint)(count + AnswerTokens > 768 ? 1024 : 768);
        parameters.Batch = BatchSize;
        parameters.MicroBatch = 128;
        parameters.Threads = threads;
        parameters.BatchThreads = batchThreads;
        parameters.FlashAttention = FlashAttentionEnabled;
        parameters.KeyType = Q8;
        parameters.ValueType = Q8;
        parameters.NoPerformanceLog = 1;
        IntPtr context = llama_init_from_model(model, parameters);
        if (context == IntPtr.Zero) return 5;

        IntPtr sampler = IntPtr.Zero;
        try
        {
            fixed (int* buffer = tokens)
            {
                for (int start = 0; start < count; start += BatchSize)
                {
                    Batch batch = new Batch { Count = Math.Min(BatchSize, count - start), Tokens = (IntPtr)(buffer + start) };
                    if (llama_decode(context, batch) != 0) return 6;
                }
            }
            sampler = llama_sampler_chain_init(llama_sampler_chain_default_params());
            if (sampler == IntPtr.Zero) return 7;
            llama_sampler_chain_add(sampler, llama_sampler_init_top_k(40));
            llama_sampler_chain_add(sampler, llama_sampler_init_top_p(0.95f, (UIntPtr)1));
            llama_sampler_chain_add(sampler, llama_sampler_init_min_p(0.05f, (UIntPtr)1));
            llama_sampler_chain_add(sampler, llama_sampler_init_temp(0.18f));
            llama_sampler_chain_add(sampler, llama_sampler_init_dist(42));
            byte[] piece = new byte[4096];
            for (int step = 0; step < AnswerTokens; step++)
            {
                int token = llama_sampler_sample(sampler, context, -1);
                if (llama_vocab_is_eog(vocabulary, token)) break;
                int length = llama_token_to_piece(vocabulary, token, piece, piece.Length, 0, false);
                if (length > 0) { Console.WriteLine(Convert.ToBase64String(piece, 0, length)); Console.Out.Flush(); }
                if (llama_decode(context, new Batch { Count = 1, Tokens = (IntPtr)(&token) }) != 0) return 6;
            }
            Console.WriteLine("DONE");
            Console.Out.Flush();
            return 0;
        }
        finally
        {
            if (sampler != IntPtr.Zero) llama_sampler_free(sampler);
            llama_free(context);
        }
    }
}
